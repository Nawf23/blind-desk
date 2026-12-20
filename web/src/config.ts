import type { Address } from 'viem';

export type DeskId = 'live' | 'demo';

export type DeskConfig = {
  id: DeskId;
  name: string;
  desk: Address;
  oracle: Address;
  /** The demo desk uses a simulated price anyone can move, so the flow can be shown in seconds. */
  simulatedPrice: boolean;
  priceSource: string;
};

// v2 deployment (confidential fee + payout), from contracts/ignition/deployments/chain-97.
export const TOKEN: Address = '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5';

export const DESKS: Record<DeskId, DeskConfig> = {
  live: {
    id: 'live',
    name: 'Live desk',
    desk: '0x16e322cAA1d36c37217cA3F903cfA9D8d1b1547F',
    oracle: '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273',
    simulatedPrice: false,
    priceSource: 'Chainlink BTC/USD',
  },
  demo: {
    id: 'demo',
    name: 'Demo desk',
    desk: '0x4A01ef725E7a9Fc84aDCA169c4d3cc24854FCf7c',
    oracle: '0xE6EE0199eE6eC5eAf9B79f9a79B457115DcF80d2',
    simulatedPrice: true,
    priceSource: 'Simulated BTC/USD',
  },
};

export const CHAIN_ID = 97;
export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const GITHUB = 'https://github.com/Nawf23/blind-desk';
