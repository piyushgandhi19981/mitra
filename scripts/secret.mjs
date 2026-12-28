import { randomBytes, randomInt } from "node:crypto";

/** Prints fresh values for .env or for the Vercel settings page. Nothing is saved or sent anywhere. */
const letters = "abcdefghjkmnpqrstuvwxyz23456789";
const group = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join("");

console.log(`MITRA_SECRET=${randomBytes(48).toString("base64url")}`);
console.log(`MITRA_SETUP_CODE=${[group(), group(), group()].join("-")}`);
