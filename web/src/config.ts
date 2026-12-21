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

// v3 deployment (after the independent review), from contracts/ignition/deployments/chain-97.
/**
 * Tier the website opens. Tier 1 is free, so trying Blind Desk never asks for a token approval.
 * Tier 0 (a $100 fee paid privately in test dollars) is also live on both desks; see the README.
 */
export const TIER_ID = 1;

export const TOKEN: Address = '0x652B9fE85D88d4634a6e16F616Cb1347144F6dd5';

export const DESKS: Record<DeskId, DeskConfig> = {
  live: {
    id: 'live',
    name: 'Live desk',
    desk: '0x7F4bDD6c3D4c913f4b058f75f72b4280BDE121A1',
    oracle: '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273',
    simulatedPrice: false,
    priceSource: 'Chainlink BTC/USD',
  },
  demo: {
    id: 'demo',
    name: 'Demo desk',
    desk: '0x5b2aCaA1AC4d6e78a7EEeE238663661aa0E34F73',
    oracle: '0x5f3d0797440606D2a24781d7d4647551eC2C7C16',
    simulatedPrice: true,
    priceSource: 'Simulated BTC/USD',
  },
};

export const CHAIN_ID = 97;
export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const GITHUB = 'https://github.com/Nawf23/blind-desk';
