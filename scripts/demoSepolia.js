const hre = require("hardhat");
const {
  generateSecretKey,
  encryptFile,
  decryptFile,
  sha256Hex,
} = require("../utils/cryptoHelper");

async function main() {
  const contractAddress = process.env.CONTRACT_ADDRESS;
  if (!contractAddress) {
    throw new Error("Vui lòng điền CONTRACT_ADDRESS vào file .env trước!");
  }

  const [alice, bob] = await hre.ethers.getSigners();
  const exchange = await hre.ethers.getContractAt("DigitalFileExchange", contractAddress);

  const price = hre.ethers.parseEther("0.001"); // 0.001 Sepolia ETH
  const revealTimeout = 600; // 10 phút
  const disputeWindow = 300; // 5 phút
  const secretFile = Buffer.from("Du lieu bi mat giao dich tren mang Sepolia Testnet!", "utf-8");

  console.log("=== BẮT ĐẦU GIAO DỊCH MUA BÁN FILE TRÊN SEPOLIA ===");
  console.log("Người bán (Alice):", alice.address);
  console.log("Người mua (Bob)  :", bob.address);

  // 1. Alice mã hóa file off-chain và tạo deal on-chain
  const k = generateSecretKey();
  const encrypted = encryptFile(secretFile, k);
  const dealId = await exchange.nextDealId();

  console.log(`\n[1] Alice đang tạo Deal #${dealId}...`);
  let tx = await exchange
    .connect(alice)
    .createDeal(
      bob.address,
      price,
      encrypted.fileHash,
      encrypted.keyHash,
      encrypted.cipherHash,
      revealTimeout,
      disputeWindow
    );
  await tx.wait();
  console.log(" -> Tx Hash (createDeal):", tx.hash);

  // 2. Bob kiểm tra cipherHash và khóa tiền thanh toán
  console.log("\n[2] Bob kiểm tra bản mã và khóa 0.001 ETH vào hợp đồng...");
  tx = await exchange.connect(bob).fundDeal(dealId, { value: price });
  await tx.wait();
  console.log(" -> Tx Hash (fundDeal):", tx.hash);

  // 3. Alice công bố khóa giải mã k
  console.log("\n[3] Alice công bố khóa bí mật k lên blockchain...");
  tx = await exchange.connect(alice).revealKey(dealId, k);
  const receipt = await tx.wait();
  console.log(" -> Tx Hash (revealKey):", tx.hash);

  // 4. Đợi RPC đồng bộ và lấy khóa k từ blockchain
  console.log("\n[4] Bob lấy khóa k từ blockchain và giải mã tệp tin...");
  let revealedKey = hre.ethers.ZeroHash;
  while (revealedKey === hre.ethers.ZeroHash) {
    const deal = await exchange.deals(dealId);
    revealedKey = deal.revealedKey;
    if (revealedKey === hre.ethers.ZeroHash) {
      console.log(" -> Đang chờ RPC Sepolia đồng bộ trạng thái mới nhất (3s)...");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }

  const { decryptedBuffer, computedFileHash } = decryptFile(
    encrypted.ciphertextHex,
    revealedKey,
    encrypted.originalLength
  );

  console.log(" -> Khóa k lấy được từ chain:", revealedKey);
  console.log(" -> Nội dung giải mã được:", decryptedBuffer.toString("utf-8"));
  console.log(" -> Kiểm tra V(m) = SHA256(m) == d:", computedFileHash === encrypted.fileHash);
  
  if (computedFileHash === encrypted.fileHash) {
    console.log("\n[5] Tệp tin hợp lệ! Bob gọi confirmDelivery() để chuyển tiền cho Alice...");
    tx = await exchange.connect(bob).confirmDelivery(dealId);
    await tx.wait();
    console.log(" -> Tx Hash (confirmDelivery):", tx.hash);
    console.log("\n=== GIAO DỊCH HOÀN TẤT THÀNH CÔNG! ===");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});