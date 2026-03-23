import crypto from "node:crypto";
import argon2 from "argon2";

const KEY_PREFIX_LENGTH = 12;

export const generateRawApiKey = () => {
  const random = crypto.randomBytes(32).toString("hex");
  const prefix = random.slice(0, KEY_PREFIX_LENGTH);
  return {
    rawKey: `vgs_${random}`,
    prefix
  };
};

export const hashApiKey = (rawKey: string) => argon2.hash(rawKey, { type: argon2.argon2id });

export const verifyApiKeyHash = (hash: string, rawKey: string) => argon2.verify(hash, rawKey);

export const getPrefixFromRawKey = (rawKey: string) => {
  if (!rawKey.startsWith("vgs_")) {
    return "";
  }
  return rawKey.slice(4, 4 + KEY_PREFIX_LENGTH);
};
