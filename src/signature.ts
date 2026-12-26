import twilio from "twilio";

export function validateTwilioSignature(options: {
  authToken: string;
  signature: string | undefined;
  url: string;
  params?: Record<string, string>;
}): boolean {
  if (!options.authToken || !options.signature) {
    return false;
  }
  return twilio.validateRequest(
    options.authToken,
    options.signature,
    options.url,
    options.params ?? {},
  );
}

export function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}
