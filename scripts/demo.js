const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");
const { generateSecretKey, encryptFile, sha256Hex } = require("../utils/cryptoHelper");
const { PRICE, TIMEOUT, REVIEW, states, create, checkOffer, mined, reveal, verify } = require("./exchange");

async function demo(sepolia = false) {
  if (network.name !== (sepolia ? "sepolia" : "hardhat")) throw new Error("Sai mạng");
  const [scenario, input] = sepolia ? ["success", process.env.DEMO_FILE] : process.argv.slice(2);
  const mode = scenario || "success";
  if (!["success", "fraud", "timeout", "silent"].includes(mode))
    throw new Error("Chọn success, fraud, timeout hoặc silent");
  const source = fs.readFileSync(input || "sample.txt");
  const expected = sha256Hex(source);
  const [alice, bob] = sepolia
    ? ["ALICE", "BOB"].map(role => new ethers.Wallet(process.env[role + "_PRIVATE_KEY"], ethers.provider))
    : await ethers.getSigners();
  const ex = sepolia
    ? await ethers.getContractAt("DigitalFileExchange", process.env.CONTRACT_ADDRESS, alice)
    : await ethers.deployContract("DigitalFileExchange", [], alice);
  await ex.waitForDeployment();
  const buyer = ex.connect(bob);
  fs.mkdirSync(".trade", { recursive: true });
  const dir = fs.mkdtempSync(path.join(".trade", mode + "-"));
  console.log(network.name, mode, dir, "SHA-256", expected);
  const offered = Buffer.from(source);
  if (mode === "fraud") offered[0] ^= 1;
  const key = generateSecretKey();
  const encrypted = encryptFile(offered, key);
  const file = path.join(dir, "cipher.bin");
  fs.writeFileSync(file, ethers.getBytes(encrypted.ciphertextHex));
  fs.writeFileSync(path.join(dir, "key.txt"), key, { mode: 0o600 });
  const id = await create(ex, bob.address, encrypted, expected);
  console.log("Deal", String(id));
  const data = fs.readFileSync(file);
  checkOffer(await buyer.deals(id), data, bob.address, alice.address, expected);
  await mined(buyer.fundDeal(id, { value: PRICE }));
  if (mode === "timeout") {
    await time.increase(TIMEOUT + 1);
    await mined(buyer.claimTimeoutRefund(id));
  } else {
    const receipt = await reveal(ex, id, key);
    if (mode === "silent") {
      await time.increase(REVIEW + 1);
      await mined(ex.withdrawFunds(id, data));
    }
    const result = verify(await buyer.deals(id, { blockTag: receipt.blockNumber }), data);
    if (!result.valid) {
      assert.equal(mode, "fraud");
      await mined(buyer.dispute(id, data));
    } else {
      const output = path.join(dir, "received.bin");
      fs.writeFileSync(output, result.decryptedBuffer);
      assert.deepEqual(fs.readFileSync(output), source);
      console.log("Khớp từng byte", output);
      if (mode !== "silent") await mined(buyer.confirmDelivery(id));
    }
  }
  const state = states[(await ex.deals(id)).state];
  assert.equal(state, ["fraud", "timeout"].includes(mode) ? "Refunded" : "Completed");
  console.log(state);
}

module.exports = demo;
if (require.main === module) demo().catch(error => { console.error(error.message); process.exitCode = 1; });
