import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import raw from '../data/restaurants.json' with { type: 'json' }
import dishes from '../data/dishes.json' with { type: 'json' }

export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status })
}
export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
}
const str = z.string().trim().min(1).max(150),
  money = z.number().int().positive().max(1000000)
const diet = z.enum(['veg', 'jain', 'eggetarian', 'nonveg'])
export const normalize = (s) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[- ]+/g, '_')
    .replace(/s$/, '')
    .replace(/^milk$/, 'dairy')
    .replace(/^soya$/, 'soy')
    .replace(/^(prawn|shrimp|crab)$/, 'shellfish')
    .replace(/^(cashew|almond|walnut)$/, 'tree_nut')
const allergies = z.array(str.transform(normalize)).max(30)
// Older web forms saved both selected dropdowns before the allergy checkboxes.
// Repair that specific pair, including stale selections from earlier edits.
const cityValues = new Set(Object.keys(centers).map(normalize))
export function cleanProfile(profile) {
  const { allergens, city, diet: preference } = profile
  if (allergens[0] !== normalize(city) || allergens[1] !== preference) return profile
  return {
    ...profile,
    allergens: allergens.filter((a) => !cityValues.has(a) && !diet.options.includes(a)),
  }
}
export const profileSchema = z
  .object({
    name: str.default('Guest'),
    city: z.enum(Object.keys(centers)).default('Bengaluru'),
    address: str.default('City centre'),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    diet: diet.default('veg'),
    allergens: allergies.default([]),
    budget: money.default(500),
  })
  .refine((p) => (p.lat == null) === (p.lng == null), 'Supply both coordinates.')
  .transform(cleanProfile)
// Descriptions are untrusted and deliberately excluded from every response.
export const restaurants = raw.map(({ description, ...safe }) => safe)
const byId = new Map(restaurants.map((r) => [r.id, r]))
const items = new Map(dishes.map((d) => [d.id, d]))
const menus = new Map(
  restaurants.map((r) => [r.id, dishes.filter((d) => d.restaurant_id === r.id)]),
)
export function safe(d, p) {
  if (p.diet === 'jain' && (!d.jain_friendly || d.veg_type !== 'veg')) return false
  if (
    (p.diet === 'veg' && d.veg_type !== 'veg') ||
    (p.diet === 'eggetarian' && d.veg_type === 'nonveg')
  )
    return false
  const tags = new Set(d.allergens)
  if (d.veg_type === 'egg') tags.add('egg')
  if (/paneer|butter|rasmalai/i.test(d.name)) tags.add('dairy')
  if (/prawn|crab/i.test(d.name)) tags.add('shellfish')
  if (/peanut/i.test(d.name)) tags.add('peanut')
  return !p.allergens.some(
    (a) =>
      tags.has(a) ||
      (a === 'nut' && (tags.has('peanut') || tags.has('tree_nut'))) ||
      d.name.toLowerCase().includes(a.replaceAll('_', ' ')),
  )
}
export function conflictsWithDiet(query, diet) {
  if (!query || diet === 'nonveg') return false
  const matches = dishes.filter((d) => d.name.toLowerCase().includes(query.toLowerCase()))
  return matches.length > 0 && !matches.some((d) => safe(d, { diet, allergens: [] }))
}
function travel(r, p) {
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng]
  const km = 111.2 * Math.hypot(r.lat - lat, (r.lng - lng) * Math.cos((lat * Math.PI) / 180))
  return Math.ceil(km * 2.5)
}
function decorate(d, p) {
  const r = byId.get(d.restaurant_id)
  return {
    ...d,
    restaurant_name: r.name,
    eta_minutes: d.prep_minutes + travel(r, p),
    eligible: safe(d, p) && r.is_open && r.city === p.city && d.price <= p.budget,
  }
}
const dish = z.object({
  id: str,
  restaurant_id: str,
  name: str,
  restaurant_name: str,
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(str),
  price: money,
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  eligible: z.boolean(),
})
const restaurant = z.object({
  id: str,
  name: str,
  city: str,
  cuisine: str,
  rating: z.number(),
  lat: z.number(),
  lng: z.number(),
  open_hours: str,
  is_open: z.boolean(),
  price_band: z.number(),
})
const line = dish.extend({ quantity: z.number().int().positive() })
const cart = z.object({ items: z.array(line), total: z.number(), eta_minutes: z.number() })
const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
const order = cart.extend({
  order_id: str,
  status: z.enum([...stages, 'CANCELLED']),
  created_at: z.number(),
  address: str,
  city: str,
})
const preview = cart.extend({
  confirmation_id: str,
  expires_at: z.number(),
  requires_extra_confirmation: z.boolean(),
  address: str,
  city: str,
})
const filters = z.object({
  query: str.optional(),
  cuisine: str.optional(),
  city: str.optional(),
  restaurant_id: str.optional(),
  diet: diet.optional(),
  veg: z.boolean().optional(),
  allergens: allergies.optional(),
  max_price: money.optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta_minutes: money.optional(),
  min_spice: z.number().int().min(1).max(5).optional(),
  max_spice: z.number().int().min(1).max(5).optional(),
})
function matches(p, r, f) {
  const q = f.query?.toLowerCase()
  return menus
    .get(r.id)
    .filter(
      (d) =>
        safe(d, p) &&
        safe(d, { diet: f.diet, allergens: f.allergens || [] }) &&
        (!f.veg || d.veg_type === 'veg') &&
        (!q || [r.name, r.cuisine, d.name].some((t) => t.toLowerCase().includes(q))) &&
        d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 1) &&
        d.spice_level <= (f.max_spice ?? 5),
    )
    .map((d) => decorate(d, p))
    .filter((d) => d.eta_minutes <= (f.max_eta_minutes ?? Infinity))
    .sort((a, b) => b.rating - a.rating || a.price - b.price)
}
function search({ profile: p }, f) {
  const results = []
  for (const r of restaurants) {
    if (
      !r.is_open ||
      p.city !== r.city ||
      (f.city && f.city !== r.city) ||
      (f.restaurant_id && r.id !== f.restaurant_id) ||
      (f.cuisine && !r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) ||
      r.rating < (f.min_rating ?? 0)
    )
      continue
    const choices = matches(p, r, f).slice(0, 4)
    if (choices.length)
      results.push({
        ...r,
        eta_minutes: Math.min(...choices.map((d) => d.eta_minutes)),
        dishes: choices,
      })
  }
  return { restaurants: results.sort((a, b) => b.rating - a.rating) }
}
function menu({ profile: p }, f) {
  const r = byId.get(f.restaurant_id)
  if (!r) fail('Restaurant not found.', 404)
  return { restaurant: r, dishes: matches(p, r, f) }
}
export function view(user, lines = user.cart) {
  const itemsWithQty = lines.map(({ id, quantity }) => ({
    ...decorate(items.get(id), user.profile),
    quantity,
  }))
  return {
    items: itemsWithQty,
    total: itemsWithQty.reduce((t, i) => t + i.price * i.quantity, 0),
    eta_minutes: Math.max(0, ...itemsWithQty.map((i) => i.eta_minutes)),
  }
}
// Enforce the user's explicit chat constraints on later edits from any client.
function checkRequest(cart, limits) {
  if (!limits || !cart.items.length) return
  if (cart.total > limits.max_price)
    fail('That exceeds your requested limit of ₹' + limits.max_price + '.')
  if (cart.eta_minutes > limits.max_eta_minutes)
    fail('That would exceed your requested delivery time.')
  if (cart.items.some((d) => !safe(d, { diet: limits.diet, allergens: limits.allergens || [] })))
    fail('The cart conflicts with your requested diet or allergy exclusions.')
}
function check(user, lines) {
  const cart = view(user, lines)
  if (cart.items.some((d) => !byId.get(d.restaurant_id).is_open)) fail('Restaurant is closed.')
  if (cart.items.some((d) => byId.get(d.restaurant_id).city !== user.profile.city))
    fail('Outside your city.')
  if (cart.items.some((d) => !safe(d, user.profile))) fail('Blocked by your diet or allergens.')
  if (cart.total > user.profile.budget)
    fail(
      '₹' +
        cart.total +
        ' exceeds your ₹' +
        user.profile.budget +
        ' budget. Change your budget in Preferences or reduce the quantity.',
    )
  if (new Set(cart.items.map((d) => d.restaurant_id)).size > 1)
    fail('Please finish or clear your cart before switching restaurants.')
  checkRequest(cart, user.constraints)
  return cart
}
export function invalidate(u) {
  delete u.pending
  delete u.chatConfirmation
  delete u.firstYes
  delete u.clarification
}
function add(u, { dish_id, quantity = 1, mode = 'add', replace_dish_id, restaurant_id }) {
  const d = items.get(dish_id)
  if (!d || (restaurant_id && restaurant_id !== d.restaurant_id)) fail('Dish not found.', 404)
  if (replace_dish_id && !u.cart.some((i) => i.id === replace_dish_id)) fail('Nothing to replace.')
  if (mode === 'add' && quantity === 0) fail('Use mode=set to remove an item.')
  const lines = u.cart.filter((i) => i.id !== replace_dish_id && i.id !== dish_id)
  const qty = quantity + (mode === 'add' ? u.cart.find((i) => i.id === dish_id)?.quantity || 0 : 0)
  if (qty > 100) fail('Maximum 100 per dish.')
  if (qty) lines.push({ id: dish_id, quantity: qty })
  const cart = check(u, lines)
  u.cart = lines
  invalidate(u)
  if (!lines.length) delete u.constraints
  return cart
}
function review(u) {
  const cart = check(u, u.cart)
  if (!cart.items.length) fail('Your cart is empty.')
  invalidate(u)
  u.pending = {
    ...cart,
    address: u.profile.address,
    city: u.profile.city,
    confirmation_id: randomUUID(),
    expires_at: Date.now() + 300000,
    requires_extra_confirmation: cart.total > 2000,
  }
  return u.pending
}
function place(u, { confirmation_id, confirm_above_2000 }) {
  const p = u.pending
  if (!p || p.confirmation_id !== confirmation_id || Date.now() >= p.expires_at)
    fail('Please preview this cart again. Confirmation missing or expired.')
  const cart = check(u, u.cart)
  if (JSON.stringify(cart.items) !== JSON.stringify(p.items) || p.total !== cart.total)
    fail('Cart changed.')
  if (cart.total > 2000 && !confirm_above_2000)
    fail('Above ₹2,000. Ask again and pass confirm_above_2000 only after a second yes.')
  const result = {
    ...cart,
    order_id: randomUUID(),
    status: 'PLACED',
    created_at: Date.now(),
    address: p.address,
    city: p.city,
  }
  u.orders.unshift(result)
  u.cart = []
  invalidate(u)
  delete u.constraints
  return result
}
export function track(u, { order_id }) {
  const o = u.orders.find((o) => o.order_id === order_id)
  if (!o) fail('Order not found.', 404)
  return {
    ...o,
    status:
      o.status === 'CANCELLED'
        ? o.status
        : stages[Math.max(0, Math.min(4, Math.floor((Date.now() - o.created_at) / 15000)))],
  }
}
function cancel(u, args) {
  const o = track(u, args)
  if (!['PLACED', 'ACCEPTED'].includes(o.status))
    fail('Cancellation is only available before preparation.')
  u.orders.find((i) => i.order_id === o.order_id).status = 'CANCELLED'
  return { ...o, status: 'CANCELLED' }
}
const ref = z.object({ order_id: str })
export const tools = {
  search_restaurants: [
    'Find open restaurants in the profile city. Returns up to four matching dishes per restaurant. ETA in minutes, price in INR.',
    filters,
    z.object({
      restaurants: z.array(restaurant.extend({ eta_minutes: z.number(), dishes: z.array(dish) })),
    }),
    search,
  ],
  get_menu: [
    'Read a menu filtered by diet, allergens and budget. Check is_open and eligible.',
    filters.extend({ restaurant_id: str }),
    z.object({ restaurant, dishes: z.array(dish) }),
    menu,
  ],
  add_to_cart: [
    'Add a dish by ID. Use mode=set with an absolute quantity (zero removes), or replace_dish_id to swap.',
    z.object({
      dish_id: str,
      restaurant_id: str.optional(),
      quantity: z.number().int().min(0).max(100).optional(),
      mode: z.enum(['add', 'set']).optional(),
      replace_dish_id: str.optional(),
    }),
    cart,
    add,
  ],
  view_cart: ['Read the current cart and total in INR.', z.object({}), cart, (u) => view(u)],
  preview_order: [
    'Show this summary to the user and ask for approval. Expires in five minutes.',
    z.object({}),
    preview,
    review,
  ],
  place_order: [
    'Only after explicit approval of the preview. Above ₹2,000 ask twice and set confirm_above_2000.',
    z.object({ confirmation_id: str, confirm_above_2000: z.boolean().optional() }),
    order,
    place,
  ],
  track_order: ['Get current order status.', ref, order, track],
  cancel_order: ['Cancel before preparation.', ref, order, cancel],
}
export function execute(u, name, args) {
  if (!Object.hasOwn(tools, name)) fail('Unknown tool.', 404)
  const [, input, output, run] = tools[name]
  return output.parse(run(u, input.parse(args)))
}
