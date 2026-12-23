const crypto = require("node:crypto");
const { getBytes, hexlify } = require("ethers");

const MAX_BYTES = 32 * 1024;
const sha256Hex = (data) => "0x" + crypto.createHash("sha256").update(data).digest("hex");
const generateSecretKey = () => hexlify(crypto.randomBytes(32));

// The same transform encrypts and decrypts. Never reuse a key across deals.
function transform(data, keyHex) {
  const key = getBytes(keyHex);
  if (key.length !== 32) throw new Error("Khóa phải dài 32 byte");
  if (!data.length || data.length > MAX_BYTES) throw new Error("Tệp phải dài 1–32768 byte");
  const out = Buffer.alloc(data.length);
  const counter = Buffer.alloc(32);
  for (let i = 0; i < data.length; i += 32) {
    counter.writeUInt32BE(i / 32, 28);
    const mask = crypto.createHash("sha256").update(key).update(counter).digest();
    for (let j = 0; j < 32 && i + j < data.length; j++) out[i+j] = data[i+j] ^ mask[j];
  }
  return out;
}

function encryptFile(fileBuffer, keyHex) {
  const ciphertext = transform(fileBuffer, keyHex);
  return {
    ciphertextHex: hexlify(ciphertext),
    originalLength: fileBuffer.length,
    fileHash: sha256Hex(fileBuffer),
    keyHash: sha256Hex(getBytes(keyHex)),
    cipherHash: sha256Hex(ciphertext),
  };
}

function decryptFile(ciphertextHex, keyHex) {
  const decryptedBuffer = transform(getBytes(ciphertextHex), keyHex);
  return { decryptedBuffer, computedFileHash: sha256Hex(decryptedBuffer) };
}

module.exports = { MAX_BYTES, sha256Hex, generateSecretKey, encryptFile, decryptFile };
