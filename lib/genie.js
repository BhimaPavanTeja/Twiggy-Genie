import { withClient } from './mcp.js'
import { restaurants, normalize, tools, invalidate, conflictsWithDiet } from './commerce.js'
import { z } from 'zod'

const numbers = {
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}
const response = (kind, text, extra = {}) => ({ kind, text, ...extra })
const ask = (text) => response('clarify', text)
const refuse = (text) => response('refuse', text)
const dishes =
  /\b(pizza|burger|sushi|pasta|sandwich|momos|mysore masala dosa|masala dosa|dosa|idli|vada pav|medu vada|upma|lemon rice|egg fried rice|fried rice|chilli paneer|manchurian|kung pao chicken|noodles|(?:chicken|mutton|egg|paneer|veg dum) biryani|biryani|paneer butter masala|kadai paneer|paneer tikka salad|paneer|butter chicken|chicken|pav bhaji|pani puri|dabeli|bhel puri|kathi roll|chaat|khichdi|salad|rasmalai|custard|chikki|gulab jamun|brownie|jeera rice|chole bhature|dal makhani|paratha|rogan josh|thali|fish fry|crab|prawn curry|prawn|rice)s?\b/
const cuisines =
  /\b(chinese|north indian|south indian|healthy|street food|seafood|dessert|sweet)s?\b/
function parse(text) {
  const filters = {}
  const cost = text
    .replaceAll(',', '')
    .replace(/\d+\s*(?:minutes?|mins?)\b/g, '')
    .match(
      /(under|below|within|budget(?: of)?|up to|max(?:imum)?|less than|₹)\s*(?:rs\.?|₹)?\s*(\d+)/,
    )
  const eta = text.match(/(\d+)\s*(?:minutes?|mins?)/)
  const rating = text.match(/(\d(?:\.\d)?)\s*\+?\s*(?:stars?|rated|rating)/)
  if (cost) filters.max_price = Number(cost[2]) - Number(/under|below|less/.test(cost[1]))
  const suffix = text.match(/(\d+)\s*(?:rupees?|rs\.?|rupaye)?\s*(?:ke andar|se kam|tak|or less)/)
  if (suffix) filters.max_price = Number(suffix[1]) - Number(text.includes('se kam'))
  if (eta) filters.max_eta_minutes = Number(eta[1])
  if (rating) filters.min_rating = Number(rating[1])
  if (/no spice|not spicy|bilkul teekha nahi/.test(text)) filters.max_spice = 1
  else if (/less spicy|mild|low spice|kam teekha/.test(text)) filters.max_spice = 2
  else if (/spicy|teekha|tikha|hot food/.test(text)) filters.min_spice = 4
  if (/\bjain\b/.test(text)) filters.diet = 'jain'
  else if (/\b(veg|vegetarian)\b/.test(text) && !/\bnon[- ]?veg/.test(text)) filters.diet = 'veg'
  const avoid = [
    ...text.matchAll(
      /\b(?:no |without |allergic to |avoid |free of )?(tree[ _-]nuts?|nuts?|peanuts?|dairy|gluten|soy|eggs?|shellfish|milk|cashews?|almonds?)(?:[- ]free)?\b/g,
    ),
  ]
  filters.allergens = avoid
    .filter((m) => m[0] !== m[1] || m[1] !== 'egg')
    .map((m) => normalize(m[1]))
  const cuisine = text.match(cuisines)?.[1]
  if (cuisine) filters.cuisine = cuisine === 'sweet' ? 'Desserts' : cuisine
  const named = restaurants.find((r) => new RegExp('\\b' + r.name.toLowerCase() + '\\b').test(text))
  const dish = text.replace(named?.name.toLowerCase() || '', '').match(dishes)?.[1]
  if (dish) filters.query = dish

  if (named) filters.restaurant_id = named.id
  return filters
}
function quantity(text) {
  const m = text.match(
    /\b(?:make it |for |order |add |get me |^)(one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|\d+)\b(?!\s*(?:min|rupees|rs|star))/,
  )
  return m ? numbers[m[1]] || Number(m[1]) : 1
}
// Optional fallback for unfamiliar phrasing. The only model capability is search.
// Never send the profile, cart, order IDs, confirmations or catalogue to a model.
async function interpret(message) {
  if (!process.env.OPENAI_API_KEY) return
  const schema = z.toJSONSchema(tools.search_restaurants[1], { io: 'input' })
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + process.env.OPENAI_API_KEY,
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || 'gpt-4.1-mini',
      messages: [
        {
          role: 'system',
          content:
            'Use search_restaurants only for clear Indian food requests. Translate into English. For unclear or unrelated requests respond without calling tools.',
        },
        { role: 'user', content: message },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'search_restaurants',
            description: tools.search_restaurants[0],
            parameters: schema,
          },
        },
      ],
    }),
  })
  if (!r.ok) return
  const fn = (await r.json()).choices[0]?.message.tool_calls?.[0]?.function
  if (fn?.name === 'search_restaurants')
    return tools.search_restaurants[1].parse(JSON.parse(fn.arguments))
}
async function preview(u, call) {
  const p = await call('preview_order')
  u.chatConfirmation = p.confirmation_id
  const lines = p.items.map((i) => i.quantity + ' × ' + i.name).join(', ')
  return response(
    'preview',
    lines +
      ' from ' +
      p.items[0].restaurant_name +
      ' for ₹' +
      p.total +
      '. Delivery to ' +
      p.address +
      ', ' +
      p.city +
      ' in about ' +
      p.eta_minutes +
      ' min.' +
      (p.requires_extra_confirmation
        ? ' This is above ₹2,000 and needs a second confirmation.'
        : '') +
      ' Place the order?',
    { preview: p },
  )
}
async function turn(u, text, call) {
  const p = u.profile
  const latest = u.orders[0]
  if (/^(yes|yes please|yes place (?:the )?order|haan|ha|confirm)[.! ]*$/.test(text)) {
    if (
      !u.pending ||
      u.pending.confirmation_id !== u.chatConfirmation ||
      u.pending.expires_at <= Date.now()
    ) {
      return ask('There’s no current chat preview. Would you like to review your cart?')
    }
    if (u.pending.requires_extra_confirmation && !u.firstYes) {
      u.firstYes = true
      return response(
        'reconfirm',
        'This order costs ₹' +
          u.pending.total +
          ', above ₹2,000. Say yes again to confirm this total.',
      )
    }
    const order = await call('place_order', {
      confirmation_id: u.chatConfirmation,
      confirm_above_2000: !!u.firstYes,
    })
    return response('placed', 'Order placed! I’ll keep you updated here.', { order })
  }
  delete u.chatConfirmation
  delete u.firstYes
  if (/\bvegan\b/.test(text))
    return refuse('The menu has no verified vegan labels, so I can’t safely choose a vegan dish.')
  if (/^(no|no thanks|stop|never mind|nevermind|nahi)[.! ]*$/.test(text)) {
    invalidate(u)
    return response('declined', 'No order placed. I’ve kept your cart for later.')
  }
  if (/\b(track|status|where is|where’s|cancel (?:my |the )?order)/.test(text)) {
    if (!latest) return refuse('You don’t have any orders yet.')
    const order = await call(text.includes('cancel') ? 'cancel_order' : 'track_order', {
      order_id: latest.order_id,
    })
    return response('status', 'Order ' + order.status.toLowerCase().replaceAll('_', ' ') + '.', {
      order,
    })
  }
  const cart = await call('view_cart')
  const last = cart.items.at(-1)
  if (/clear (?:my |the )?cart|empty (?:my |the )?cart/.test(text)) {
    for (const i of cart.items)
      await call('add_to_cart', { dish_id: i.id, mode: 'set', quantity: 0 })
    delete u.constraints
    return response('cleared', 'Your cart is empty.')
  }
  if (/^(?:review|preview|checkout|check out|place order|show (?:my )?cart|view cart)/.test(text))
    return last ? preview(u, call) : ask('What would you like to add first?')
  if (/usual|order again|reorder/.test(text)) {
    const previous = u.orders.find((o) => o.status !== 'CANCELLED')
    if (!previous) return ask('No past orders yet. What do you feel like eating?')
    if (last) return ask('Your cart already has food. Should we clear the cart first?')
    for (const i of previous.items)
      await call('add_to_cart', { dish_id: i.id, quantity: i.quantity })
    return preview(u, call)
  }
  const edit = /make (?:it|that)|^double (?:it|that)|^two more/.test(text)
  const swap = /swap|replace|less spicy|instead|something else/.test(text)
  if ((edit || swap || /^remove/.test(text)) && !last)
    return ask('Which dish did you have in mind?')
  const target =
    cart.items.find((i) => text.includes(i.name.split(' (')[0].toLowerCase())) ||
    cart.items.find((i) => text.includes('paneer') && /paneer/i.test(i.name)) ||
    last
  if (
    edit &&
    !/\b(one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|\d+|double)\b/.test(text)
  )
    return ask('How many portions would you like?')
  const qty = quantity(text)
  if (edit || /^remove/.test(text)) {
    const count = /^remove/.test(text)
      ? 0
      : text.includes('double')
        ? target.quantity * 2
        : text.includes('two more')
          ? target.quantity + 2
          : qty
    const limit = u.constraints?.max_price
    if (limit && cart.total + (count - target.quantity) * target.price > limit)
      return refuse('That exceeds your requested limit of ₹' + limit + '.')
    const updated = await call('add_to_cart', { dish_id: target.id, mode: 'set', quantity: count })
    return updated.items.length ? preview(u, call) : response('cleared', 'Removed the last dish.')
  }
  const request = swap ? text.split(/\b(?:for|with)\b/).at(-1) : text
  let filters = parse(request)
  if (filters.max_price <= 0) return refuse('No dish fits that price limit.')
  if (/from .+ \d+/.test(text) && !filters.restaurant_id)
    return refuse('I couldn’t find that restaurant in the catalogue. No items added.')
  if (
    !filters.query &&
    !filters.cuisine &&
    !filters.restaurant_id &&
    !filters.min_spice &&
    !filters.max_spice &&
    !filters.max_price &&
    !filters.max_eta_minutes &&
    !filters.diet &&
    !swap &&
    !/lunch|dinner|breakfast|surprise me|recommend|kuch bhi|snack|hungry for anything/.test(text)
  ) {
    const inferred = await interpret(text).catch(() => null)
    if (!inferred || !Object.keys(inferred).length)
      return ask('Would you like something spicy, mild or sweet?')
    filters = { ...inferred, allergens: [...filters.allergens, ...(inferred.allergens || [])] }
  }
  if (last) {
    const prior = u.constraints || {}
    filters.allergens = [...new Set([...(prior.allergens || []), ...filters.allergens])]
    if (prior.max_price)
      filters.max_price = Math.min(prior.max_price, filters.max_price ?? Infinity)
    if (prior.max_eta_minutes)
      filters.max_eta_minutes = Math.min(prior.max_eta_minutes, filters.max_eta_minutes ?? Infinity)
    if (prior.diet === 'jain' || (prior.diet === 'veg' && filters.diet !== 'jain'))
      filters.diet = prior.diet
    if (!swap || cart.items.length > 1) filters.restaurant_id = last.restaurant_id
  }
  if (swap && text.includes('less spicy')) {
    if (target.spice_level === 1) return refuse('That dish is already at the lowest spice level.')
    filters.max_spice = target.spice_level - 1
  }
  const amount = swap ? target.quantity : qty
  const left = cart.total - (swap ? target.price * target.quantity : 0)
  const cap = Math.min(filters.max_price ?? Infinity, p.budget)
  const unit = Math.floor((cap - left) / amount)
  if (!amount || amount > 100 || unit <= 0)
    return refuse('Please check the quantity and your budget of ₹' + cap + '.')
  const args = { ...filters, max_price: unit }
  const { restaurants: choices } = await call('search_restaurants', args)
  const options = choices.flatMap((r) => r.dishes).filter((d) => !swap || d.id !== target.id)
  const light = /light|breakfast/.test(text)
  options.sort((a, b) =>
    light
      ? a.spice_level - b.spice_level || a.price - b.price
      : b.rating - a.rating || a.eta_minutes - b.eta_minutes,
  )
  const choice = options.find(
    (d) => !filters.query || d.name.toLowerCase().includes(filters.query.toLowerCase()),
  )
  if (!choice && conflictsWithDiet(filters.query, p.diet)) {
    const label = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian' }[p.diet]
    return refuse(
      'Your diet is set to ' +
        label +
        ', which excludes ' +
        filters.query +
        '. If that setting is incorrect, update Diet in Preferences and try again.',
    )
  }
  if (!choice)
    return refuse(
      'No matching ' +
        (filters.query || filters.cuisine || 'dish') +
        ' in ' +
        p.city +
        ' within ₹' +
        cap +
        ' for ' +
        amount +
        ' that fits your preferences and delivery filters. Nothing added.' +
        (amount > 1 ? ' Try fewer portions. Orders above ₹2,000 need a second confirmation.' : ''),
    )
  const menu = await call('get_menu', { ...args, restaurant_id: choice.restaurant_id })
  if (!menu.dishes.some((i) => i.id === choice.id && i.eligible))
    return refuse('That dish is no longer available.')
  await call('add_to_cart', {
    dish_id: choice.id,
    quantity: amount,
    ...(swap ? { replace_dish_id: target.id } : {}),
  })
  u.constraints = filters
  return preview(u, call)
}
export async function chat(account, message, emit) {
  const u = account.user
  const before = structuredClone(u)
  const trace = []
  let result
  try {
    result = await withClient(
      u,
      (call) => turn(u, message.toLowerCase().trim(), call),
      (e) => {
        trace.push(e)
        emit(e)
      },
    )
  } catch (e) {
    if (!e.status) throw e
    for (const k of Object.keys(u)) delete u[k]
    Object.assign(u, before)
    delete u.chatConfirmation
    delete u.firstYes
    result = refuse(e.message)
  }
  u.messages = [...u.messages, { message, trace, text: result.text, kind: result.kind }].slice(-30)
  await account.save()
  for (const word of result.text.match(/\S+\s*/g)) {
    emit({ type: 'delta', text: word })
    if (process.env.NODE_ENV !== 'test') await new Promise((done) => setTimeout(done, 22))
  }
  emit({ type: 'done', ...result })
}
