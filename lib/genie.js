import { withClient } from './mcp.js'
import { tools, invalidate, conflictsWithDiet } from './commerce.js'
import { z } from 'zod'
import { parse, quantity, mergeLimits, editTarget } from './intent.js'

const response = (kind, text, extra = {}) => ({ kind, text, ...extra })
const ask = (text) => response('clarify', text)
const refuse = (text) => response('refuse', text)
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
      return u.cart.length
        ? ask(
            'There’s no current preview. What would you like to change, or should I show the cart again?',
          )
        : ask('Your cart is empty. What would you like to order?')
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
  const clarification = u.clarification
  delete u.clarification
  if (u.chatConfirmation) invalidate(u)
  if (
    /\b(?:don['’]t|do not|never|no need to|not to)\s+(?:please\s+)?(?:clear|empty|cancel|remove|place|order|buy|add|replace|swap|checkout)\b/.test(
      text,
    )
  )
    return response('declined', 'I left your cart and orders unchanged.')
  if (/\bvegan\b/.test(text))
    return refuse('The menu has no verified vegan labels, so I can’t safely choose a vegan dish.')
  if (/^(no|no thanks|stop|never mind|nevermind|nahi)[.! ]*$/.test(text)) {
    invalidate(u)
    return response('declined', 'No order placed. I’ve kept your cart for later.')
  }
  const cancellation =
    /^(?:please )?cancel (?:my |the )?(?:last |latest )?order(?: please)?[.!]*$/.test(text)
  if (cancellation || /\b(track|status|where is|where’s)\b/.test(text)) {
    if (!latest) return refuse('You don’t have any orders yet.')
    const order = await call(cancellation ? 'cancel_order' : 'track_order', {
      order_id: latest.order_id,
    })
    return response('status', 'Order ' + order.status.toLowerCase().replaceAll('_', ' ') + '.', {
      order,
    })
  }
  const cart = await call('view_cart')
  const last = cart.items.at(-1)
  if (/^(?:please )?(?:clear|empty) (?:my |the )?cart(?: please)?[.!]*$/.test(text)) {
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
    if (last)
      return ask(
        'Your cart already has food. Would you like to review it or type “clear cart” first?',
      )
    for (const i of previous.items)
      await call('add_to_cart', { dish_id: i.id, quantity: i.quantity })
    return preview(u, call)
  }
  if (/\bcancel\b/.test(text))
    return ask('Do you want to cancel your latest order? Say “cancel my order” to confirm.')
  const requestedSwap = /\b(?:swap|replace|less spicy|instead|something else)\b/.test(text)
  const followupSwap = clarification?.replace && !/^(?:order|add|remove|swap|replace)\b/.test(text)
  const swap = requestedSwap || followupSwap
  const remove = /^remove\b/.test(text)
  const countRequest = quantity(text)
  const edit =
    !swap &&
    (/\bmake (?:it|that)\b|^double (?:it|that)|^two more/.test(text) ||
      (clarification?.edit && countRequest != null))
  const qty = countRequest ?? clarification?.quantity ?? 1
  if ((edit || swap || remove) && !last) {
    if (edit) u.clarification = { quantity: countRequest, filters: parse(text) }
    return ask('Which dish did you have in mind?')
  }
  const target = followupSwap
    ? cart.items.find((i) => i.id === clarification.replace)
    : edit || swap || remove
      ? editTarget(cart.items, text)
      : undefined
  if ((edit || swap || remove) && !target) return ask('Which item in your cart do you mean?')
  if (swap && /^(?:swap|replace)\b/.test(text) && !/\b(?:for|with|less spicy)\b/.test(text)) {
    u.clarification = { replace: target.id, filters: parse(text) }
    return ask('What should I replace ' + target.name + ' with?')
  }
  if (edit && countRequest == null && !text.includes('double')) {
    u.clarification = { edit: true }
    return ask('How many portions would you like?')
  }
  if (edit || remove) {
    const count = remove
      ? 0
      : text.includes('double')
        ? target.quantity * 2
        : text.includes('two more')
          ? target.quantity + 2
          : qty
    if (!remove && !count) return ask('How many portions would you like?')
    if (edit) u.constraints = mergeLimits(parse(text), u.constraints)
    const updated = await call('add_to_cart', { dish_id: target.id, mode: 'set', quantity: count })
    return updated.items.length ? preview(u, call) : response('cleared', 'Removed the last dish.')
  }
  const request =
    swap && !followupSwap
      ? text
          .split(/\b(?:for|with)\b/)
          .slice(1)
          .join(' ') || text
      : text
  let filters = mergeLimits(parse(request), clarification?.filters)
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
    !filters.min_rating &&
    (!swap || (followupSwap && !requestedSwap)) &&
    !/lunch|dinner|breakfast|surprise me|recommend|kuch bhi|snack|anything|you choose/.test(text)
  ) {
    const inferred = await interpret(text).catch(() => null)
    if (!inferred || !Object.keys(inferred).length) {
      u.clarification = { quantity: qty, filters }
      return ask('Would you like something spicy, mild or sweet?')
    }
    filters = mergeLimits(inferred, filters)
  }
  if (last) {
    filters = mergeLimits(filters, u.constraints)
    if (!swap || cart.items.length > 1) {
      if (filters.restaurant_id && filters.restaurant_id !== last.restaurant_id)
        return refuse(
          'Your cart is from ' + last.restaurant_name + '. Clear it before switching restaurants.',
        )
      filters.restaurant_id = last.restaurant_id
    }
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
  if (!choice) {
    const requested = filters.query || filters.cuisine || 'dish'
    const note =
      'I couldn’t find ' +
      requested +
      ' in ' +
      p.city +
      ' for ' +
      amount +
      ' within ₹' +
      cap +
      ' and your current filters. Your cart is unchanged.'
    // Show a compatible option without adding a substitute or relaxing safety limits.
    const broader = filters.query
      ?.split(' ')
      .find((word) => ['chicken', 'paneer', 'mutton', 'egg', 'rice', 'dosa'].includes(word))
    if (broader && broader !== filters.query) {
      const alternatives = await call('search_restaurants', { ...args, query: broader })
      const option = alternatives.restaurants
        .flatMap((r) => r.dishes)
        .find((d) => d.name.toLowerCase().includes(broader) && d.id !== target?.id)
      if (option)
        return refuse(
          note +
            ' One alternative is ' +
            amount +
            ' × ' +
            option.name +
            ' for ₹' +
            option.price * amount +
            '.',
        )
    }
    return refuse(note)
  }
  const menu = await call('get_menu', { ...args, restaurant_id: choice.restaurant_id })
  if (!menu.dishes.some((i) => i.id === choice.id && i.eligible))
    return refuse('That dish is no longer available.')
  u.constraints = filters
  await call('add_to_cart', {
    dish_id: choice.id,
    quantity: amount,
    ...(swap ? { replace_dish_id: target.id } : {}),
  })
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
    invalidate(u)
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
