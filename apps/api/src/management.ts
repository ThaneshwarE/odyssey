import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import {
  actionRequest, applyOrderAction, createCustomer, createMenuItem, customerInput, customerView,
  editCustomer, editMenuItem, getCustomer, getOrder, getRestaurant, listCustomers, listMenu,
  listOrders, menuInput, menuPatch, menuView, orderFilters, restaurantView, storedOrder,
} from '@odyssey/db'
import type { Clock } from '@odyssey/domain'
import { failures, json, orderSummary, receipt, security, serialize, type Env } from './ordering'

const byId = z.object({ id: z.string().min(1) })
const event = z.object({
  version: z.int(), fromStatus: storedOrder.shape.status.nullable(),
  toStatus: storedOrder.shape.status, createdAt: z.iso.datetime(),
}).openapi('OrderEvent')
const detail = orderSummary.extend({
  notes: z.string(), items: receipt.shape.items, history: z.array(event),
}).openapi('OrderDetail')

function renderOrder(order: Awaited<ReturnType<typeof getOrder>>) {
  return detail.parse({
    ...serialize(order),
    history: order.history.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })),
  })
}

// This module runs behind the shared /api/* authentication middleware.
// A path ID identifies a resource only within the authenticated restaurant.
export function registerManagement(app: OpenAPIHono<Env>, clock: Clock) {
  app.openapi(createRoute({
    method: 'get', path: '/api/restaurant', operationId: 'getRestaurant', security,
    responses: { 200: json('Authenticated restaurant', restaurantView), ...failures },
  }), async c => c.json(await getRestaurant(c.var.db, c.var.restaurantId), 200))

  app.openapi(createRoute({
    method: 'get', path: '/api/menu', operationId: 'listMenu', security,
    responses: { 200: json('Menu including unavailable items', z.array(menuView)), ...failures },
  }), async c => c.json(await listMenu(c.var.db, c.var.restaurantId), 200))

  app.openapi(createRoute({
    method: 'post', path: '/api/menu', operationId: 'createMenuItem', security,
    request: { body: { ...json('New menu item', menuInput), required: true } },
    responses: { 201: json('Created item', menuView), ...failures },
  }), async c => c.json(await createMenuItem(c.var.db, c.var.restaurantId, c.req.valid('json')), 201))

  app.openapi(createRoute({
    method: 'patch', path: '/api/menu/{id}', operationId: 'editMenuItem', security,
    request: { params: byId, body: { ...json('Fields to change', menuPatch), required: true } },
    responses: { 200: json('Updated item', menuView), ...failures },
  }), async c => c.json(await editMenuItem(c.var.db, c.var.restaurantId, c.req.valid('param').id, c.req.valid('json')), 200))

  app.openapi(createRoute({
    method: 'get', path: '/api/customers', operationId: 'listCustomers', security,
    responses: { 200: json('Restaurant customers', z.array(customerView)), ...failures },
  }), async c => c.json(await listCustomers(c.var.db, c.var.restaurantId), 200))

  app.openapi(createRoute({
    method: 'get', path: '/api/customers/{id}', operationId: 'getCustomer', security,
    request: { params: byId },
    responses: { 200: json('Customer', customerView), ...failures },
  }), async c => c.json(await getCustomer(c.var.db, c.var.restaurantId, c.req.valid('param').id), 200))

  app.openapi(createRoute({
    method: 'post', path: '/api/customers', operationId: 'createCustomer', security,
    request: { body: { ...json('New customer', customerInput), required: true } },
    responses: { 201: json('Created customer', customerView), ...failures },
  }), async c => c.json(await createCustomer(c.var.db, c.var.restaurantId, c.req.valid('json')), 201))

  app.openapi(createRoute({
    method: 'patch', path: '/api/customers/{id}', operationId: 'editCustomer', security,
    request: { params: byId, body: { ...json('Updated customer name', customerInput), required: true } },
    responses: { 200: json('Updated customer', customerView), ...failures },
  }), async c => c.json(await editCustomer(c.var.db, c.var.restaurantId, c.req.valid('param').id, c.req.valid('json')), 200))

  app.openapi(createRoute({
    method: 'get', path: '/api/orders', operationId: 'listOrders', security,
    request: { query: orderFilters },
    responses: { 200: json('Orders, newest first', z.array(orderSummary)), ...failures },
  }), async c => {
    const orders = await listOrders(c.var.db, c.var.restaurantId, c.req.valid('query'))
    return c.json(orders.map(serialize), 200)
  })

  app.openapi(createRoute({
    method: 'get', path: '/api/orders/{id}', operationId: 'getOrder', security,
    request: { params: byId },
    responses: { 200: json('Order with receipt, allowed actions and history', detail), ...failures },
  }), async c => c.json(renderOrder(await getOrder(c.var.db, c.var.restaurantId, c.req.valid('param').id)), 200))

  app.openapi(createRoute({
    method: 'get', path: '/api/orders/{id}/history', operationId: 'getOrderHistory', security,
    request: { params: byId },
    responses: { 200: json('Events in version order', z.array(event)), ...failures },
  }), async c => {
    const order = await getOrder(c.var.db, c.var.restaurantId, c.req.valid('param').id)
    return c.json(renderOrder(order).history, 200)
  })

  app.openapi(createRoute({
    method: 'post', path: '/api/orders/{id}/actions/{action}', operationId: 'applyOrderAction', security,
    request: {
      params: byId.extend({ action: actionRequest.shape.action }),
      body: { ...json('Version the operator reviewed', actionRequest.omit({ action: true })), required: true },
    },
    responses: { 200: json('Updated order and history', detail), ...failures },
  }), async c => {
    const { id, action } = c.req.valid('param')
    const updated = await applyOrderAction(c.var.db, c.var.restaurantId, id, { ...c.req.valid('json'), action }, clock)
    return c.json(renderOrder(updated), 200)
  })
}
