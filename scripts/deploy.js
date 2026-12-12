const hre = require("hardhat");

async function main() {
  const [alice] = await hre.ethers.getSigners();
  console.log("Đang deploy DigitalFileExchange bằng ví Alice:", alice.address);

  const DigitalFileExchange = await hre.ethers.getContractFactory("DigitalFileExchange");
  const exchange = await DigitalFileExchange.deploy();
  await exchange.waitForDeployment();

  const contractAddress = await exchange.getAddress();
  console.log("Deploy thành công! Địa chỉ Contract trên Sepolia:", contractAddress);
  console.log("Hãy copy địa chỉ này dán vào biến CONTRACT_ADDRESS trong file .env");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});