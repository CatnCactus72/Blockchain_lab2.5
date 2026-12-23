const fs = require("node:fs");
const path = require("node:path");
const [network, action, ...args] = process.argv.slice(2);
if (!["localhost", "sepolia"].includes(network)) {
  console.error("Cú pháp: npm run trade -- localhost|sepolia <lệnh> ... (xem README)");
  process.exit(1);
}
process.env.HARDHAT_NETWORK = network;
const { ethers } = require("hardhat");
const { encryptFile, generateSecretKey, sha256Hex } = require("../utils/cryptoHelper");
const { PRICE, states, mined, create, checkOffer, verify, reveal } = require("./exchange");

async function signer(role) {
  if (network === "localhost") return (await ethers.getSigners())[role === "ALICE" ? 0 : 1];
  const key = process.env[role + "_PRIVATE_KEY"];
  if (!key) throw new Error("Thiếu " + role + "_PRIVATE_KEY");
  return new ethers.Wallet(key, ethers.provider);
}

async function main() {
  const arity = { deploy: 0, sell: 3, fund: 4, reveal: 2, receive: 3,
    dispute: 2, withdraw: 2, refund: 1, status: 1, hash: 1 };
  if (!Object.hasOwn(arity, action) || args.length !== arity[action])
    throw new Error("Sai tên lệnh hoặc số tham số, xem README");
  const [first, second, third, fourth] = args;
  if (action === "hash") return console.log(sha256Hex(fs.readFileSync(first)));
  const localFile = ".trade/localhost.txt";
  if (action === "deploy") {
    const alice = await signer("ALICE");
    const ex = await ethers.deployContract("DigitalFileExchange", [], alice);
    await ex.waitForDeployment();
    console.log("CONTRACT_ADDRESS=" + ex.target, "Alice", alice.address);
    if (network === "localhost") {
      fs.mkdirSync(".trade", { recursive: true });
      fs.writeFileSync(localFile, ex.target);
      console.log("Bob", (await signer("BOB")).address);
    }
    return;
  }
  const address = network === "localhost" ? fs.readFileSync(localFile, "utf8") : process.env.CONTRACT_ADDRESS;
  if (!address || await ethers.provider.getCode(address) === "0x")
    throw new Error("Chưa có hợp đồng, kiểm tra mạng và địa chỉ");
  const role = ["sell", "reveal", "withdraw"].includes(action) ? "ALICE" : "BOB";
  const account = action === "status" ? ethers.provider : await signer(role);
  const ex = await ethers.getContractAt("DigitalFileExchange", address, account);
  if (action === "sell") {
    const key = generateSecretKey();
    const encrypted = encryptFile(fs.readFileSync(first), key);
    fs.mkdirSync(third, { recursive: true });
    fs.writeFileSync(path.join(third, "key.txt"), key, { flag: "wx", mode: 0o600 });
    fs.writeFileSync(path.join(third, "cipher.bin"), ethers.getBytes(encrypted.ciphertextHex), { flag: "wx" });
    console.log("Deal", String(await create(ex, second, encrypted)), "SHA-256", encrypted.fileHash);
    return;
  }
  const id = BigInt(first);
  if (id < 0n || id >= await ex.nextDealId()) throw new Error("Deal không tồn tại");
  const d = await ex.deals(id);
  if (action === "status") {
    console.log(states[d.state], "Alice", d.seller, "Bob", d.buyer,
      "ETH", ethers.formatEther(d.price), "SHA-256", d.fileHash, "bytes", String(d.originalLength));
    if (d.state === 1n) console.log("Hạn gửi khóa (Unix)", String(d.fundedAt + d.revealTimeout));
    if (d.state === 2n) console.log("Alice có thể chứng minh sau (Unix)", String(d.revealedAt + d.reviewWindow));
    return;
  }
  if (action === "refund") return void await mined(ex.claimTimeoutRefund(id));
  if (action === "reveal") return reveal(ex, id, fs.readFileSync(second, "utf8").trim());
  const data = fs.readFileSync(second);
  if (action === "fund") {
    checkOffer(d, data, account.address, third, fourth);
    await mined(ex.fundDeal(id, { value: PRICE }));
    return;
  }
  const result = verify(d, data);
  if (action === "receive") {
    if (!result.valid) throw new Error("Tệp sai, dùng dispute để đòi tiền");
    fs.writeFileSync(third, result.decryptedBuffer, { flag: "wx" });
    console.log("Đã lưu", third, result.computedFileHash);
    if (d.state === 2n) await mined(ex.confirmDelivery(id));
  } else if (action === "dispute") {
    if (result.valid) throw new Error("Tệp đúng, từ chối khiếu nại");
    await mined(ex.dispute(id, data));
  } else {
    if (!result.valid) throw new Error("Tệp sai, không được rút tiền");
    await mined(ex.withdrawFunds(id, data));
  }
}

main().catch(error => {
  console.error(network === "localhost" ? error.message : (error.shortMessage || error.reason || "Lỗi Sepolia, kiểm tra cấu hình, tham số và trạng thái giao dịch"));
  process.exitCode = 1;
});
