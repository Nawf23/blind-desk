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

export const DESKS: Record<DeskId, DeskConfig> = {
  live: {
    id: 'live',
    name: 'Live desk',
    desk: '0x92c0aA0a1c619200CD877D267F2CdF3767348f78',
    oracle: '0x90A788e66A557DaAC52D25C260F7aE027c8D46b7',
    simulatedPrice: false,
    priceSource: 'Chainlink BTC/USD',
  },
  demo: {
    id: 'demo',
    name: 'Demo desk',
    desk: '0xA806f338DCd9a463cB57a9D3E8d94BF9b50f2586',
    oracle: '0x22516d758356aF4432228a7A0CA1974fc6b3981B',
    simulatedPrice: true,
    priceSource: 'Simulated BTC/USD',
  },
};

export const CHAIN_ID = 97;
export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const GITHUB = 'https://github.com/Nawf23/blind-desk';
