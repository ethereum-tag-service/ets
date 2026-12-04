import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";

const mnemonic = process.env.MNEMONIC;
if (!mnemonic) {
  console.error("MNEMONIC is not set. Export it before running this script.");
  process.exit(1);
}
const seed = mnemonicToSeedSync(mnemonic);
const hdKey = HDKey.fromMasterSeed(seed);
const path = "m/44'/60'/0'/0/5"; // Position 5
const derivedKey = hdKey.derive(path);
if (!derivedKey.privateKey) {
  throw new Error("Failed to derive private key");
}
const privateKey = `0x${Buffer.from(derivedKey.privateKey).toString("hex")}`;
console.log(`Private Key (position 5): ${privateKey}`);
