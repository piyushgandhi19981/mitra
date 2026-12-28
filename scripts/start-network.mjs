import { spawn } from "node:child_process";
import { networkInterfaces } from "node:os";

/**
 * Starts Mitra for the phones and computers in your own Wi-Fi. Because others in the network could
 * open the page as well, the first account then needs your setup code, as it does online.
 */
try {
  process.loadEnvFile(".env");
} catch {
  // There is no .env file. The values can also be set in the terminal.
}
const code = process.env.MITRA_SETUP_CODE?.trim() ?? "";
if (code.length < 8) {
  console.error('Please choose a setup code first (at least 8 characters), for example in a file called ".env":\n\nMITRA_SETUP_CODE=your-own-code\n\nThe command "npm run secret" suggests one.');
  process.exit(1);
}
const port = process.env.PORT || "3000";
const addresses = Object.values(networkInterfaces()).flat().filter((entry) => entry?.family === "IPv4" && !entry.internal);
for (const entry of addresses) console.log(`Open on your phone: http://${entry.address}:${port}`);

const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", port], { stdio: "inherit", env: { ...process.env, MITRA_NETWORK: "true" } });
server.on("exit", (status) => process.exit(status ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
