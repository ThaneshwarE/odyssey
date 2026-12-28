import { and, eq } from 'drizzle-orm'
import { OrderingError } from '@odyssey/domain'
import type { Database } from './index'
import { customers, menuItems, restaurants } from './schema'
import { customerInput, menuInput, menuPatch } from './validation'

export async function getRestaurant(db: Database, restaurantId: string) {
  const [row] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId))
  if (!row) throw new OrderingError('RESTAURANT_NOT_FOUND', 'Restaurant not found.')
  return row
}

const menuFields = {
  id: menuItems.id, name: menuItems.name, description: menuItems.description,
  priceCents: menuItems.priceCents, available: menuItems.available,
}

export function listMenu(db: Database, restaurantId: string) {
  return db.select(menuFields).from(menuItems).where(eq(menuItems.restaurantId, restaurantId))
    .orderBy(menuItems.name, menuItems.id)
}

export async function createMenuItem(db: Database, restaurantId: string, input: unknown) {
  const values = menuInput.parse(input)
  const [item] = await db.insert(menuItems).values({ ...values, id: crypto.randomUUID(), restaurantId })
    .returning(menuFields)
  if (!item) throw new Error('Menu insert returned no row')
  return item
}

export async function editMenuItem(db: Database, restaurantId: string, id: string, input: unknown) {
  const changes = menuPatch.parse(input)
  const [item] = await db.update(menuItems).set(changes)
    .where(and(eq(menuItems.restaurantId, restaurantId), eq(menuItems.id, id))).returning(menuFields)
  if (!item) throw new OrderingError('ITEM_NOT_FOUND', 'Menu item not found.')
  return item
}

const customerFields = { id: customers.id, name: customers.name }
export function listCustomers(db: Database, restaurantId: string) {
  return db.select(customerFields).from(customers).where(eq(customers.restaurantId, restaurantId))
    .orderBy(customers.name, customers.id)
}

export async function getCustomer(db: Database, restaurantId: string, id: string) {
  const [row] = await db.select(customerFields).from(customers)
    .where(and(eq(customers.restaurantId, restaurantId), eq(customers.id, id)))
  if (!row) throw new OrderingError('CUSTOMER_NOT_FOUND', 'Customer not found.')
  return row
}

export async function createCustomer(db: Database, restaurantId: string, input: unknown) {
  const values = customerInput.parse(input)
  const [row] = await db.insert(customers).values({ ...values, id: crypto.randomUUID(), restaurantId })
    .returning(customerFields)
  if (!row) throw new Error('Customer insert returned no row')
  return row
}

export async function editCustomer(db: Database, restaurantId: string, id: string, input: unknown) {
  const values = customerInput.parse(input)
  const [row] = await db.update(customers).set(values)
    .where(and(eq(customers.restaurantId, restaurantId), eq(customers.id, id))).returning(customerFields)
  if (!row) throw new OrderingError('CUSTOMER_NOT_FOUND', 'Customer not found.')
  return row
}
