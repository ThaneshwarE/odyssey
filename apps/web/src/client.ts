import {
  applyOrderAction, chatWithAssistant, decideProposal, getOrder, getRestaurant,
  getSettings, listCustomers, listOrders, patchSettings,
  type ChatWithAssistantBody, type DecideProposalBody, type OrderingProblem,
  type OrderSummary, type PatchSettingsBody,
} from './generated/api'

// These public seed tokens only select a demo restaurant. The API resolves the owner.
export const restaurants = {
  'demo-marios': "Mario's Pizza",
  'demo-sakura': 'Sakura Sushi',
}
export type Token = keyof typeof restaurants
export type Action = OrderSummary['allowedActions'][number]

export class ApiError extends Error {
  constructor(readonly problem: OrderingProblem) {
    super(problem.message)
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message
  return 'Could not verify the result. Check the API connection and refresh before trying again.'
}

// Orval returns a response even for HTTP errors. Only hand successful data to React.
async function read<T extends { status: number; data: unknown }>(request: Promise<T>) {
  const response = await request
  if (response.status !== 200) {
    const error = response.data as OrderingProblem
    if (!error?.message) throw new Error('Unexpected response')
    throw new ApiError(error)
  }
  return response.data as Extract<T, { status: 200 }>['data']
}

export function restaurantClient(token: Token) {
  const options = (timeout = 15000) => ({
    headers: { Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(timeout),
  })
  return {
    async overview() {
      const [restaurant, settings, orders, customers] = await Promise.all([
        read(getRestaurant(options())), read(getSettings(options())),
        read(listOrders(undefined, options())), read(listCustomers(options())),
      ])
      return { restaurant, settings, orders, customers }
    },
    order: (id: string) => read(getOrder(encodeURIComponent(id), options())),
    act: (order: OrderSummary, action: Action) =>
      read(applyOrderAction(encodeURIComponent(order.id), action, { expectedVersion: order.version }, options())),
    save: (body: PatchSettingsBody) => read(patchSettings(body, options())),
    chat: (body: ChatWithAssistantBody) => read(chatWithAssistant(body, options(55000))),
    decide: (id: string, decision: DecideProposalBody['decision']) =>
      read(decideProposal(id, { decision }, options())),
  }
}
export type Client = ReturnType<typeof restaurantClient>
export type Overview = Awaited<ReturnType<Client['overview']>>

// Vite can serve the page before the local Worker finishes starting. Only
// retry the initial reads. A write could have succeeded before a disconnect.
export async function initialOverview(api: Pick<Client, 'overview'>, signal: AbortSignal): Promise<Overview> {
  const delays = [1000, 2000, 4000]
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      return await api.overview()
    } catch (error) {
      const delay = delays[attempt]
      if (delay === undefined || (error instanceof ApiError && error.problem.code !== 'UNAVAILABLE')) throw error
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
}

export const money = (cents: number) => '€' + (cents / 100).toFixed(2)
export const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ')
export function localTime(date: string, timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone,
  }).format(new Date(date))
}
