// Only for two dedicated test wallets on the same machine.
require("./demo")(true).catch(error => {
  console.error(error.shortMessage || error.reason || "Kiểm tra .env, mạng Sepolia và trạng thái deal.");
  process.exitCode = 1;
});
