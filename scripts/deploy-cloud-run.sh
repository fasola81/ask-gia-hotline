#!/usr/bin/env bash
# One-command Cloud Run deploy for Ask Gia.
# Required: GCP_PROJECT_ID, and either gcloud auth or GCP_SERVICE_ACCOUNT_KEY.
# Runtime secrets: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, GEMINI_API_KEY
# (environment variables, or already stored in Secret Manager).

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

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
  --allow-unauthenticated \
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
  --set-env-vars "GEMINI_MODEL=${GEMINI_MODEL:-gemini-helium},REQUIRE_TWILIO_SIGNATURE=1,TTS_PROVIDER=${TTS_PROVIDER:-ElevenLabs},TTS_VOICE=${TTS_VOICE:-UgBBYS2sOqTuMpoF3BR0-v4}" \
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
TWIML="$(curl -fsS -X POST "${SERVICE_URL}/voice")"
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
