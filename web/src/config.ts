import type { Address } from 'viem';

export type DeskId = 'live' | 'demo';

export type DeskConfig = {
  id: DeskId;
  name: string;
  desk: Address;
  oracle: Address;
  /** The demo desk uses a simulated price that is separate for each tester, so the flow can be shown in seconds. */
  simulatedPrice: boolean;
  priceSource: string;
};

// v4 deployment, from contracts/ignition/deployments/chain-97.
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
    desk: '0x8c063a57cae398A0497FD80abDF61ec7bec89938',
    oracle: '0x3aB586dDD456A2f10A818BA342aeCE1dAd98E273',
    simulatedPrice: false,
    priceSource: 'Chainlink BTC/USD',
  },
  demo: {
    id: 'demo',
    name: 'Demo desk',
    desk: '0x07361dDF1d1e2340F59b12A194003Aa8767C6615',
    oracle: '0x3D3A487f29a1b940e8CA596150B3933BF25b1179',
    simulatedPrice: true,
    priceSource: 'Simulated BTC/USD',
  },
};

export const CHAIN_ID = 97;
export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const GITHUB = 'https://github.com/Nawf23/blind-desk';
