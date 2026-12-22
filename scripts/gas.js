const { ethers, network } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { MAX_BYTES, encryptFile } = require("../utils/cryptoHelper");

async function gas(tx) {
  return Number((await (await tx).wait()).gasUsed);
}

async function main() {
  if (network.name !== "hardhat") throw new Error("Chỉ đo trên Hardhat");
  const [, bob] = await ethers.getSigners();
  const ex = await ethers.deployContract("DigitalFileExchange");
  const buyer = ex.connect(bob);
  const rows = [];
  for (const size of [1, 32, 1024, 8192, MAX_BYTES]) {
    const row = { bytes: size };
    for (const valid of [true, false]) {
      // Reproducible benchmark fixtures only. Never use these keys for sales.
      const key = ethers.id("fixture-" + size + "-" + valid);
      const e = encryptFile(Buffer.alloc(size, 65), key);
      const id = await ex.nextDealId();
      await ex.createDeal(bob.address, 1, valid ? e.fileHash : ethers.ZeroHash,
        e.keyHash, e.cipherHash, size, 600, 300);
      await buyer.fundDeal(id, { value: 1 });
      row.reveal = await gas(ex.revealKey(id, key));
      if (valid) {
        await time.increase(301);
        row.withdraw = await gas(ex.withdrawFunds(id, e.ciphertextHex));
      } else {
        row.dispute = await gas(buyer.dispute(id, e.ciphertextHex));
      }
    }
    rows.push(row);
  }
  console.table(rows);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
