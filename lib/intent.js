import { restaurants, normalize } from './commerce.js'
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
const dishes =
  /\b(pizza|burger|sushi|pasta|sandwich|momos|mysore masala dosa|masala dosa|dosa|idli|vada pav|medu vada|upma|lemon rice|egg fried rice|fried rice|chilli paneer|manchurian|kung pao chicken|noodles|(?:chicken|mutton|egg|paneer|veg dum) biryani|biryani|paneer butter masala|kadai paneer|paneer tikka salad|paneer|butter chicken|chicken|pav bhaji|pani puri|dabeli|bhel puri|kathi roll|chaat|khichdi|salad|rasmalai|custard|chikki|gulab jamun|brownie|jeera rice|chole bhature|dal makhani|paratha|rogan josh|thali|fish fry|crab|prawn curry|prawn|rice)s?\b/
const cuisines =
  /\b(chinese|north indian|south indian|healthy|street food|seafood|dessert|sweet)s?\b/
export function parse(text) {
  const filters = {}
  const cost = text
    .replaceAll(',', '')
    .replace(/\d+\s*(?:minutes?|mins?)\b/g, '')
    .match(
      /(under|below|within|budget(?: of| is|:)?|up to|max(?:imum)?|less than|₹)\s*(?:rs\.?|inr|₹)?\s*(\d+)/,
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
  else if (/\beggetarian\b/.test(text)) filters.diet = 'eggetarian'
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
  if (dish === 'biryani' && /\bveg(?:etarian)? biryani/.test(text))
    filters.query = 'veg dum biryani'

  if (named) filters.restaurant_id = named.id
  return filters
}
export function quantity(text) {
  const m = text.match(
    /\b(?:make (?:it|that) |for |order |add |get me |bring me |i want |^)(one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|\d+)\b(?!\s*(?:min|rupees|rs|star))/,
  )
  return m ? numbers[m[1]] || Number(m[1]) : undefined
}

// Only carry safety constraints across turns. Cuisine, keywords and spice are
// local to a dish, so a swap may ask for a different flavour or cuisine.
export function mergeLimits(filters, prior = {}) {
  const combined = {
    ...filters,
    allergens: [...new Set([...(prior.allergens || []), ...(filters.allergens || [])])],
  }
  for (const key of ['max_price', 'max_eta_minutes']) {
    if (prior[key] != null) combined[key] = Math.min(prior[key], filters[key] ?? Infinity)
  }
  const strictness = ['nonveg', 'eggetarian', 'veg', 'jain']
  if (strictness.indexOf(prior.diet) > strictness.indexOf(filters.diet)) combined.diet = prior.diet
  return combined
}

// Match only the source of a swap. Never remove the last line just because
// a named source is missing, or guess when two variants could match.
export function editTarget(items, text) {
  const source = text.split(/\b(?:for|with)\b/)[0]
  const query = parse(source).query
  if (!query) {
    if (
      /^(?:remove|swap|replace)\b/.test(source) &&
      !/^(?:remove|swap|replace) (?:it|that|this|the last (?:item|dish))\s*$/.test(source)
    )
      return
    return items.at(-1)
  }
  const matches = items.filter((i) => i.name.toLowerCase().includes(query))
  if (matches.length === 1) return matches[0]
  return matches.find((i) => source.includes(i.name.toLowerCase()))
}
