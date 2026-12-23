require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config({ quiet: true });

module.exports = {
  solidity: {
    version: "0.8.20",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    hardhat: {},
    localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      chainId: 11155111,
      // Sign explicitly in the CLI so each user only needs their own key.
      accounts: [],
    },
  },
};
