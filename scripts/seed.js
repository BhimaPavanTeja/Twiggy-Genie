import { restaurants } from '../lib/commerce.js'
import dishes from '../data/dishes.json' with { type: 'json' }
import assert from 'node:assert/strict'
const ids = new Set(restaurants.map((r) => r.id))
assert.equal(ids.size, 120)
assert.equal(new Set(dishes.map((d) => d.id)).size, 3000)
assert.ok(dishes.every((d) => ids.has(d.restaurant_id)))
console.log('Verified 120 restaurants and 3,000 dishes. JSON is loaded on startup.')
