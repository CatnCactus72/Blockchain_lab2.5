const { ethers, network } = require("hardhat");
async function main() {
  const alice = network.name === "sepolia"
    ? new ethers.Wallet(process.env.ALICE_PRIVATE_KEY, ethers.provider)
    : (await ethers.getSigners())[0];
  const ex = await ethers.deployContract("DigitalFileExchange", [], alice);
  await ex.waitForDeployment();
  console.log(network.name, "CONTRACT_ADDRESS=" + ex.target);
}
main().catch(error => {
  console.error(error.shortMessage || "Kiểm tra cấu hình mạng và ví Alice.");
  process.exitCode = 1;
});
