import type { CreateJobInput } from "../types";

const BLOCKLIST = ["child sexual abuse", "csam"];

function asNumber(value: unknown, fallback?: number): number {
  if (value === undefined || value === null || value === "") {
    if (fallback === undefined) {
      throw new Error("missing number");
    }
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error("invalid number");
  }
  return parsed;
}

export function validateCreateJobInput(input: unknown): CreateJobInput {
  if (!input || typeof input !== "object") {
    throw new Error("request body must be an object");
  }

  const payload = input as Record<string, unknown>;
  const prompt = String(payload.prompt ?? "").trim();
  if (!prompt) {
    throw new Error("prompt is required");
  }
  if (prompt.length > 4000) {
    throw new Error("prompt is too long");
  }
  const lowered = prompt.toLowerCase();
  if (BLOCKLIST.some((entry) => lowered.includes(entry))) {
    throw new Error("prompt is blocked");
  }

  const width = asNumber(payload.width);
  const height = asNumber(payload.height);
  const steps = asNumber(payload.steps, 9);
  const randomizeSeed = Boolean(payload.randomizeSeed);
  const seed = randomizeSeed ? createRandomSeed() : asNumber(payload.seed, 42);

  if (width < 256 || width > 1024 || width % 64 !== 0) {
    throw new Error("width must be between 256 and 1024 and divisible by 64");
  }
  if (height < 256 || height > 1024 || height % 64 !== 0) {
    throw new Error("height must be between 256 and 1024 and divisible by 64");
  }
  if (steps < 1 || steps > 9) {
    throw new Error("steps must be between 1 and 9");
  }

  return {
    prompt,
    width,
    height,
    steps,
    seed,
    randomizeSeed
  };
}

function createRandomSeed(): number {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return values[0];
}
