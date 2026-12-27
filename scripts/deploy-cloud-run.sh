#!/usr/bin/env bash
# One-command Cloud Run deploy for Ask Gia.
# Required: GCP_PROJECT_ID, and either gcloud auth or GCP_SERVICE_ACCOUNT_KEY.
# Runtime secrets: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, GEMINI_API_KEY
# (environment variables, or already stored in Secret Manager).

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# Load missing or empty variables from .env without evaluating shell code.
if [[ -f "$ROOT/.env" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    case "$line" in
      ""|\#*) continue ;;
    esac
    if [[ "$line" != *=* ]]; then
      continue
    fi
    key="${line%%=*}"
    val="${line#*=}"
    key="$(printf '%s' "$key" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    if ! [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      continue
    fi
    if [[ ${#val} -ge 2 ]]; then
      if [[ "${val:0:1}" == '"' && "${val: -1}" == '"' ]] || [[ "${val:0:1}" == "'" && "${val: -1}" == "'" ]]; then
        val="${val:1:${#val}-2}"
      fi
    fi
    if [[ -z "${!key:-}" ]]; then
      export "${key}=${val}"
    fi
  done < "$ROOT/.env"
fi

PROJECT_ID="${GCP_PROJECT_ID:-}"
REGION="${GCP_REGION:-us-central1}"
SERVICE="${CLOUD_RUN_SERVICE:-ask-gia}"
KEY_FILE=""

if [[ -z "$PROJECT_ID" ]]; then
  echo "Set GCP_PROJECT_ID to the Google Cloud project that will host Ask Gia." >&2
  exit 1
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "Install the Google Cloud CLI, then run this script again." >&2
  exit 1
fi

cleanup() {
  if [[ -n "$KEY_FILE" && -f "$KEY_FILE" ]]; then
    rm -f "$KEY_FILE"
  fi
}
trap cleanup EXIT

if [[ -n "${GCP_SERVICE_ACCOUNT_KEY:-}" ]]; then
  KEY_FILE="$(mktemp)"
  printf '%s' "$GCP_SERVICE_ACCOUNT_KEY" > "$KEY_FILE"
  gcloud auth activate-service-account --key-file="$KEY_FILE" >/dev/null
fi

gcloud config set project "$PROJECT_ID" >/dev/null

echo "Enabling required Google Cloud APIs..."
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  iam.googleapis.com \
  --project "$PROJECT_ID"

upsert_secret() {
  local name="$1"
  local value="$2"
  if [[ -z "$value" ]]; then
    if ! gcloud secrets describe "$name" --project "$PROJECT_ID" >/dev/null 2>&1; then
      echo "Missing $name. Set it in the environment or create the Secret Manager secret first." >&2
      exit 1
    fi
    return
  fi
  if gcloud secrets describe "$name" --project "$PROJECT_ID" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets versions add "$name" --project "$PROJECT_ID" --data-file=- >/dev/null
  else
    printf '%s' "$value" | gcloud secrets create "$name" --project "$PROJECT_ID" --data-file=- >/dev/null
  fi
}

upsert_secret TWILIO_ACCOUNT_SID "${TWILIO_ACCOUNT_SID:-}"
upsert_secret TWILIO_AUTH_TOKEN "${TWILIO_AUTH_TOKEN:-}"
upsert_secret GEMINI_API_KEY "${GEMINI_API_KEY:-}"

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for secret in TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN GEMINI_API_KEY; do
  gcloud secrets add-iam-policy-binding "$secret" \
    --project "$PROJECT_ID" \
    --member "serviceAccount:${RUNTIME_SA}" \
    --role roles/secretmanager.secretAccessor \
    --quiet >/dev/null
done

echo "Deploying $SERVICE to Cloud Run in $REGION..."
gcloud run deploy "$SERVICE" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --source . \
  --no-invoker-iam-check \
  --port 8080 \
  --timeout 3600 \
  --session-affinity \
  --min-instances 1 \
  --max-instances 2 \
  --cpu 1 \
  --memory 512Mi \
  --concurrency 80 \
  --no-cpu-throttling \
  --no-use-http2 \
  --cpu-boost \
  --set-secrets "TWILIO_ACCOUNT_SID=TWILIO_ACCOUNT_SID:latest,TWILIO_AUTH_TOKEN=TWILIO_AUTH_TOKEN:latest,GEMINI_API_KEY=GEMINI_API_KEY:latest" \
  --set-env-vars "GEMINI_MODEL=${GEMINI_MODEL:-gemini-3.5-flash-lite},REQUIRE_TWILIO_SIGNATURE=1,TTS_PROVIDER=${TTS_PROVIDER:-ElevenLabs},TTS_VOICE=${TTS_VOICE:-cgSgspJ2msm6clMCkdW9-flash_v2_5-0.95_0.75_0.75}" \
  --quiet

SERVICE_URL="$(gcloud run services describe "$SERVICE" --project "$PROJECT_ID" --region "$REGION" --format='value(status.url)')"
SERVICE_URL="${SERVICE_URL%/}"

echo "Setting PUBLIC_BASE_URL to the service URL..."
gcloud run services update "$SERVICE" \
  --project "$PROJECT_ID" \
  --region "$REGION" \
  --update-env-vars "PUBLIC_BASE_URL=${SERVICE_URL}" \
  --quiet

echo "Checking /health and /voice..."
curl -fsS "${SERVICE_URL}/health"
echo

VOICE_URL="${SERVICE_URL}/voice"
UNSIGNED_STATUS="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$VOICE_URL")"
if [[ "$UNSIGNED_STATUS" != "403" ]]; then
  echo "Expected unsigned POST /voice to return 403, got ${UNSIGNED_STATUS}." >&2
  exit 1
fi
echo "Unsigned POST /voice rejected with 403 as expected."

SIGN_TOKEN="${TWILIO_AUTH_TOKEN:-}"
if [[ -z "$SIGN_TOKEN" ]]; then
  SIGN_TOKEN="$(gcloud secrets versions access latest --secret=TWILIO_AUTH_TOKEN --project="$PROJECT_ID")"
fi
TWILIO_SIG="$(printf '%s' "$SIGN_TOKEN" | node -e '
  const fs = require("fs");
  const crypto = require("crypto");
  const token = fs.readFileSync(0, "utf8");
  const url = process.argv[1];
  process.stdout.write(crypto.createHmac("sha1", token).update(url, "utf8").digest("base64"));
' "$VOICE_URL")"
unset SIGN_TOKEN

TWIML="$(curl -fsS -X POST -H "X-Twilio-Signature: ${TWILIO_SIG}" "$VOICE_URL")"
unset TWILIO_SIG
echo "$TWIML"
EXPECTED_WS="wss://${SERVICE_URL#https://}/ws"
if [[ "$TWIML" != *"$EXPECTED_WS"* ]]; then
  echo "TwiML did not include the expected WebSocket URL ${EXPECTED_WS}." >&2
  exit 1
fi

echo
echo "Cloud Run URL: ${SERVICE_URL}"
echo "Twilio voice webhook (HTTP POST): ${SERVICE_URL}/voice"
echo "ConversationRelay WebSocket: ${EXPECTED_WS}"
