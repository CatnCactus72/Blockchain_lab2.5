const crypto = require("crypto");

/**
 * Tính mã băm SHA-256 và trả về chuỗi hex chuẩn Solidity (0x...)
 */
function sha256Hex(buffer) {
  return "0x" + crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Sinh khóa bí mật ngẫu nhiên 32 bytes (256-bit)
 */
function generateSecretKey() {
  return "0x" + crypto.randomBytes(32).toString("hex");
}

/**
 * Pad dữ liệu (Buffer) thành bội số của 32 bytes bằng zero-padding
 */
function padTo32Bytes(buffer) {
  const remainder = buffer.length % 32;
  if (remainder === 0 && buffer.length > 0) {
    return buffer;
  }
  const padLength = remainder === 0 ? 32 : 32 - remainder;
  return Buffer.concat([buffer, Buffer.alloc(padLength, 0)]);
}

/**
 * Tạo keystream 32 bytes cho khối thứ i: SHA256(key || uint256(i))
 */
function deriveKeystreamBlock(keyHex, blockIndex) {
  const keyBuf = Buffer.from(keyHex.slice(2), "hex");
  const indexBuf = Buffer.alloc(32);
  indexBuf.writeBigUInt64BE(BigInt(blockIndex), 24); // Encode uint256 (32 bytes big-endian)
  return crypto
    .createHash("sha256")
    .update(Buffer.concat([keyBuf, indexBuf]))
    .digest();
}

/**
 * Mã hóa tệp tin m bằng khóa k
 * @param {Buffer} fileBuffer Dữ liệu tệp tin gốc m
 * @param {string} keyHex Khóa bí mật k (0x... 32 bytes)
 */
function encryptFile(fileBuffer, keyHex) {
  const originalLength = fileBuffer.length;
  const padded = padTo32Bytes(fileBuffer);
  const numBlocks = padded.length / 32;
  const cipherBlocks = [];

  for (let i = 0; i < numBlocks; i++) {
    const plainBlock = padded.subarray(i * 32, (i + 1) * 32);
    const keystream = deriveKeystreamBlock(keyHex, i);
    const cipherBlock = Buffer.alloc(32);

    for (let b = 0; b < 32; b++) {
      cipherBlock[b] = plainBlock[b] ^ keystream[b];
    }
    cipherBlocks.push(cipherBlock);
  }

  const ciphertext = Buffer.concat(cipherBlocks);

  return {
    ciphertextHex: "0x" + ciphertext.toString("hex"),
    originalLength,
    fileHash: sha256Hex(fileBuffer),      // d = SHA256(m)
    keyHash: sha256Hex(Buffer.from(keyHex.slice(2), "hex")), // h_k = SHA256(k)
    cipherHash: sha256Hex(ciphertext),   // h_c = SHA256(c)
  };
}

/**
 * Giải mã bản mã c bằng khóa k và cắt về đúng độ dài gốc
 * @param {string} ciphertextHex Bản mã c (0x...)
 * @param {string} keyHex Khóa k đã công bố (0x...)
 * @param {number} originalLength Độ dài byte ban đầu của tệp m
 */
function decryptFile(ciphertextHex, keyHex, originalLength) {
  const ciphertext = Buffer.from(ciphertextHex.slice(2), "hex");
  const numBlocks = ciphertext.length / 32;
  const plainBlocks = [];

  for (let i = 0; i < numBlocks; i++) {
    const cipherBlock = ciphertext.subarray(i * 32, (i + 1) * 32);
    const keystream = deriveKeystreamBlock(keyHex, i);
    const plainBlock = Buffer.alloc(32);

    for (let b = 0; b < 32; b++) {
      plainBlock[b] = cipherBlock[b] ^ keystream[b];
    }
    plainBlocks.push(plainBlock);
  }

  const decryptedPadded = Buffer.concat(plainBlocks);
  const decryptedFile = decryptedPadded.subarray(0, originalLength);

  return {
    decryptedBuffer: decryptedFile,
    computedFileHash: sha256Hex(decryptedFile),
  };
}

module.exports = {
  sha256Hex,
  generateSecretKey,
  encryptFile,
  decryptFile,
};