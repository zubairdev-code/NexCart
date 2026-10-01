const Category = require('../models/Category');
const Product = require('../models/Product');

// Two providers supported: Gemini (genuinely free tier, no card required) and Anthropic (paid).
// Gemini is preferred when both keys are set, since it costs nothing to run.
const PROVIDER = process.env.GEMINI_API_KEY ? 'gemini' : process.env.ANTHROPIC_API_KEY ? 'anthropic' : null;

const isConfigured = () => !!PROVIDER;

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.6-flash';
const MAX_HISTORY_MESSAGES = 12; // keep the request small; the widget is for quick help, not long conversations

let cachedAnthropicClient = null;
function getAnthropicClient() {
  if (cachedAnthropicClient) return cachedAnthropicClient;
  const Anthropic = require('@anthropic-ai/sdk');
  cachedAnthropicClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cachedAnthropicClient;
}

async function callAnthropic(systemPrompt, history, message) {
  const client = getAnthropicClient();
  const response = await client.messages.create({
    model: ANTHROPIC_MODEL,
    max_tokens: 400,
    system: systemPrompt,
    messages: [...history, { role: 'user', content: message }]
  });
  return response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

async function callGemini(systemPrompt, history, message) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`;
  const contents = [
    ...history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    { role: 'user', parts: [{ text: message }] }
  ];

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents,
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: { maxOutputTokens: 400 }
    })
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Gemini API ${res.status}: ${errBody.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
  return text;
}

/** Builds a short snapshot of the catalog so the assistant can make relevant, grounded suggestions
 *  instead of guessing — without dumping the entire product list into the prompt. */
async function buildStoreContext(settings, currencySymbol) {
  const [categories, popular] = await Promise.all([
    Category.find({ isActive: true }).select('name').limit(20).lean(),
    Product.find({ isActive: true }).sort({ numReviews: -1 }).limit(12).select('name price discountPrice brand category').populate('category', 'name').lean()
  ]);

  const categoryList = categories.map((c) => c.name).join(', ');
  const productList = popular
    .map((p) => `- ${p.name} (${p.category ? p.category.name : 'uncategorised'}) — ${currencySymbol}${(p.discountPrice || p.price).toFixed(2)}`)
    .join('\n');

  return `Store name: ${settings.storeName}
Currency: ${currencySymbol.trim()}
Free shipping threshold: ${currencySymbol}${settings.freeShippingThreshold}
Store email: ${settings.storeEmail || 'not published'}
Categories: ${categoryList || 'none yet'}

Some popular products currently in stock:
${productList || '(catalog is empty right now)'}`;
}

function buildSystemPrompt(storeContext) {
  return `You are the friendly shopping assistant for ${storeContext.split('\n')[0].replace('Store name: ', '')}, an online marketplace. You help visitors with:
- Finding products or categories (based on the catalog snapshot below — never invent products that aren't listed)
- General questions about shipping, returns, and how checkout works
- Explaining how to track an order: direct them to the "Track order" link in the top menu, or /orders/track, where they enter their tracking number and the email used at checkout
- Explaining how to create an account, reset a password, or contact support

Ground rules:
- You do NOT have access to any specific customer's order, account, or payment details — never claim to look one up. If asked, politely direct them to /orders/track or to log in and check "My orders".
- Keep replies short and conversational (2-4 sentences), like a helpful store assistant, not a wall of text.
- If you don't know something about this specific store, say so plainly rather than guessing.
- Only discuss this store and shopping-related topics; politely decline anything unrelated.

Store snapshot (for grounding your answers — do not repeat this verbatim, just use it):
${storeContext}`;
}

/**
 * Sends a chat message to Claude with store context. Returns { reply } or { reply, error: true }
 * with a friendly fallback message — never throws, so a broken/missing API key can't crash the page.
 */
async function chat({ message, history = [], settings, currencySymbol }) {
  if (!PROVIDER) {
    return {
      reply: "I'm not quite set up yet — please contact support directly for now, or check our FAQ and shipping info in the footer.",
      configured: false
    };
  }

  try {
    const storeContext = await buildStoreContext(settings, currencySymbol);
    const systemPrompt = buildSystemPrompt(storeContext);
    const trimmedHistory = history.slice(-MAX_HISTORY_MESSAGES).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '').slice(0, 2000)
    }));
    const userMessage = String(message).slice(0, 2000);

    const reply =
      PROVIDER === 'gemini'
        ? await callGemini(systemPrompt, trimmedHistory, userMessage)
        : await callAnthropic(systemPrompt, trimmedHistory, userMessage);

    return { reply: reply || "Sorry, I didn't quite catch that — could you rephrase?", configured: true };
  } catch (err) {
    console.error('[ai-assistant] chat failed:', err.message);
    return {
      reply: "Sorry, I'm having trouble responding right now. Please try again in a moment, or contact support.",
      configured: true,
      error: true
    };
  }
}

module.exports = { chat, isConfigured };
