const { ethers } = require("hardhat");
const { sha256Hex, decryptFile } = require("../utils/cryptoHelper");

const PRICE = ethers.parseEther("0.001");
const TIMEOUT = 600;
const REVIEW = 300;
const states = ["Created", "Funded", "KeyRevealed", "Completed", "Refunded"];

async function mined(tx) {
  const receipt = await (await tx).wait();
  console.log(receipt.hash, "| gas", receipt.gasUsed.toString());
  return receipt;
}

async function create(exchange, buyer, encrypted, digest = encrypted.fileHash) {
  const receipt = await mined(exchange.createDeal(buyer, PRICE, digest,
    encrypted.keyHash, encrypted.cipherHash, encrypted.originalLength, TIMEOUT, REVIEW));
  return receipt.logs.find(log => log.fragment?.name === "DealCreated").args.dealId;
}

function checkCipher(d, data) {
  if (BigInt(data.length) !== d.originalLength || sha256Hex(data) !== d.cipherHash)
    throw new Error("Bản mã sai độ dài hoặc sai SHA-256");
}

function checkOffer(d, data, buyer, seller, digest) {
  if (d.state !== 0n || d.buyer !== ethers.getAddress(buyer) ||
      d.seller !== ethers.getAddress(seller) || d.price !== PRICE ||
      d.fileHash !== digest.toLowerCase() || d.revealTimeout !== BigInt(TIMEOUT) ||
      d.reviewWindow !== BigInt(REVIEW)) throw new Error("Điều khoản không khớp");
  checkCipher(d, data);
}

function verify(d, data) {
  if (![2n, 3n].includes(d.state)) throw new Error("Chưa thể nhận tệp");
  checkCipher(d, data);
  const result = decryptFile(ethers.hexlify(data), d.revealedKey);
  return { valid: result.computedFileHash === d.fileHash, ...result };
}

async function reveal(exchange, id, key) {
  const d = await exchange.deals(id);
  const latest = await ethers.provider.getBlock("latest");
  if (d.state !== 1n || d.seller !== await exchange.runner.getAddress() ||
      sha256Hex(ethers.getBytes(key)) !== d.keyHash) throw new Error("Kiểm tra lại giao dịch hoặc khóa");
  if (BigInt(latest.timestamp + 90) >= d.fundedAt + d.revealTimeout)
    throw new Error("Quá sát hạn, dừng công bố để tránh lộ khóa khi giao dịch trễ");
  return mined(exchange.revealKey(id, key));
}

module.exports = { PRICE, TIMEOUT, REVIEW, states, mined, create, checkOffer, verify, reveal };
