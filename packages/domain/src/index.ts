// Pass the clock into order rules so tests can choose an exact instant.
export type Clock = () => Date
export const systemClock: Clock = () => new Date()
export * from './hours'
export * from './ordering'
export * from './lifecycle'
