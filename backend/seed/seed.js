require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const { slugify, generateSku, generateOrderNumber, generateTrackingNumber } = require('../utils/helpers');

const User = require('../models/User');
const Category = require('../models/Category');
const Product = require('../models/Product');
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const Review = require('../models/Review');
const Coupon = require('../models/Coupon');
const Setting = require('../models/Setting');
const JobPosting = require('../models/JobPosting');
const JobApplication = require('../models/JobApplication');
const Warehouse = require('../models/Warehouse');
const Rider = require('../models/Rider');

// Curated real product photos (direct Unsplash CDN, verified reachable), keyed by the
// product's `query` field below. Falls back to a neutral placeholder photo if a query
// is ever missing from this map, so the seed never breaks even if a specific ID is stale.
const IMAGE_IDS = {
  'wireless headphones': ['1505740420928-5e560c06d30e', '1618366712010-f4ae9c647dcb', '1546435770-a3e426bf472b', '1613040809024-b4ef7ba99bc3'],
  'wireless earbuds': ['1572569511254-d8f925fe2cbb', '1606841837239-c5a1a4a07af7', '1606741965326-cb990ae01bb2', '1600294037681-c80b4cb5b434'],
  'smart watch': ['1579586337278-3befd40fd17a', '1546868871-7041f2a55e12', '1508685096489-7aacd43bd3b1', '1624096104992-9b4fa3a279dd'],
  'fitness band': ['1517420879524-86d64ac2f339', '1461141346587-763ab02bced9', '1579586337278-3befd40fd17a', '1517420879524-86d64ac2f339'],
  'gaming laptop': ['1496181133206-80ce9b88a853', '1525547719571-a2d4ac8945e2', '1531297484001-80022131f5a1', '1498050108023-c5249f4df085'],
  'ultrabook laptop': ['1541807084-5c52b6b3adef', '1611186871348-b1ce696e52c9', '1496181133206-80ce9b88a853', '1515378791036-0648a3ef77b2'],
  'smartphone': ['1511707171634-5f897ff02aa9', '1512499617640-c74ae3a79d37', '1592286927505-1def25115481', '1523206489230-c012c64b2b48'],
  'android phone': ['1598327105666-5b89351aff97', '1533228100845-08145b01de14', '1511707171634-5f897ff02aa9', '1592286927505-1def25115481'],
  'running shoes': ['1542291026-7eec264c27ff', '1595950653106-6c9ebd614d3a', '1560769629-975ec94e6a86', '1539185441755-769473a23570'],
  'casual sneakers': ['1595950653106-6c9ebd614d3a', '1549298916-b41d501d3772', '1543508282-6319a3e2621f', '1560343090-f0409e92791a'],
  'formal leather shoes': ['1614252369475-531eba835eb1', '1533867617858-e7b97e060509', '1614252369475-531eba835eb1', '1533867617858-e7b97e060509'],
  'hiking boots': ['1520639888713-7851133b1ed0', '1520639888713-7851133b1ed0', '1520639888713-7851133b1ed0', '1520639888713-7851133b1ed0'],
  'backpack': ['1553062407-98eeb64c6a62', '1622560480605-d83c853bc5c3', '1553062407-98eeb64c6a62', '1622560480605-d83c853bc5c3'],
  'office chair': ['1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8'],
  'mesh office chair': ['1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8', '1580480055273-228ff5388ef8'],
  'standing desk': ['1497215728101-856f4ea42174', '1497215728101-856f4ea42174', '1497215728101-856f4ea42174', '1497215728101-856f4ea42174'],
  'mechanical keyboard': ['1618384887929-16ec33fab9ef', '1595225476474-460658ecc7dc', '1618384887929-16ec33fab9ef', '1595225476474-460658ecc7dc'],
  'gaming mouse': ['1527814050087-3793815479db', '1527814050087-3793815479db', '1527814050087-3793815479db', '1527814050087-3793815479db'],
  'game controller': ['1591105575633-922c8ecd9927', '1655560378428-7605bda51749', '1591105575633-922c8ecd9927', '1655560378428-7605bda51749'],
  'bluetooth speaker': ['1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1'],
  'mirrorless camera': ['1502920917128-1aa500764cbd', '1516035069371-29a1b244cc32', '1502920917128-1aa500764cbd', '1516035069371-29a1b244cc32'],
  'tablet computer': ['1544244015-0df4b3ffc6b0', '1561154464-82e9adf32764', '1544244015-0df4b3ffc6b0', '1561154464-82e9adf32764'],
  'rain jacket men': ['1544022613-e87ca75a784a', '1544022613-e87ca75a784a', '1544022613-e87ca75a784a', '1544022613-e87ca75a784a'],
  'sunglasses': ['1511499767150-a48a237f0083', '1572635196237-14b3f281503f', '1511499767150-a48a237f0083', '1572635196237-14b3f281503f'],
  'water bottle': ['1602143407151-7111542de6e8', '1602143407151-7111542de6e8', '1602143407151-7111542de6e8', '1602143407151-7111542de6e8'],
  'earbuds pro': ['1572569511254-d8f925fe2cbb', '1606220945770-b5b6c2c55bf1', '1606841837239-c5a1a4a07af7', '1567928513899-997d98489fbd'],
  'desk lamp': ['1507473885765-e6ed057f782c', '1507473885765-e6ed057f782c', '1507473885765-e6ed057f782c', '1507473885765-e6ed057f782c'],
  'kitchen blender': ['1585515320310-259814833e62', '1585515320310-259814833e62', '1585515320310-259814833e62', '1585515320310-259814833e62'],
  '4k monitor': ['1527443224154-c4a3942d3acf', '1547082299-de196ea013d6', '1527443224154-c4a3942d3acf', '1547082299-de196ea013d6'],
  'power bank': ['1609692814858-f7cd2f0afa4f', '1609692814858-f7cd2f0afa4f', '1609692814858-f7cd2f0afa4f', '1609692814858-f7cd2f0afa4f'],
  'cotton t-shirt': ['1521572163474-6864f9cf17ab', '1503341504253-dff4815485f1', '1521572163474-6864f9cf17ab', '1503341504253-dff4815485f1'],
  'pullover hoodie': ['1556821840-3a63f95609a7', '1556821840-3a63f95609a7', '1556821840-3a63f95609a7', '1556821840-3a63f95609a7'],
  'slim fit jeans': ['1542272604-787c3835535d', '1541099649105-f69ad21f3246', '1542272604-787c3835535d', '1541099649105-f69ad21f3246'],
  'floral dress': ['1595777457583-95e059d581b8', '1595777457583-95e059d581b8', '1595777457583-95e059d581b8', '1595777457583-95e059d581b8'],
  'denim jacket women': ['1544441893-675973e31985', '1544441893-675973e31985', '1544441893-675973e31985', '1544441893-675973e31985'],
  'yoga leggings': ['1506629082955-511b1aa562c8', '1506629082955-511b1aa562c8', '1506629082955-511b1aa562c8', '1506629082955-511b1aa562c8'],
  'smart tv': ['1593359677879-a4bb92f829d1', '1593359677879-a4bb92f829d1', '1593359677879-a4bb92f829d1', '1593359677879-a4bb92f829d1'],
  'coffee maker': ['1495474472287-4d71bcdd2085', '1495474472287-4d71bcdd2085', '1495474472287-4d71bcdd2085', '1495474472287-4d71bcdd2085'],
  'air fryer': ['1626200419199-391ae4be7a41', '1626200419199-391ae4be7a41', '1626200419199-391ae4be7a41', '1626200419199-391ae4be7a41'],
  'cookware set': ['1584990347449-a0a5a11ea3ce', '1584990347449-a0a5a11ea3ce', '1584990347449-a0a5a11ea3ce', '1584990347449-a0a5a11ea3ce'],
  'memory foam pillow': ['1584100936595-c0654b55a2e6', '1584100936595-c0654b55a2e6', '1584100936595-c0654b55a2e6', '1584100936595-c0654b55a2e6'],
  'skincare set': ['1556228720-195a672e8a03', '1556228720-195a672e8a03', '1556228720-195a672e8a03', '1556228720-195a672e8a03'],
  'hair dryer': ['1522338140262-f46f5913618a', '1522338140262-f46f5913618a', '1522338140262-f46f5913618a', '1522338140262-f46f5913618a'],
  'electric shaver': ['1621607512214-68297480165e', '1621607512214-68297480165e', '1621607512214-68297480165e', '1621607512214-68297480165e'],
  'yoga mat': ['1592432678016-e910b452f9a2', '1592432678016-e910b452f9a2', '1592432678016-e910b452f9a2', '1592432678016-e910b452f9a2'],
  'dumbbell set': ['1517836357463-d25dfeac3438', '1517836357463-d25dfeac3438', '1517836357463-d25dfeac3438', '1517836357463-d25dfeac3438'],
  'camping tent': ['1504280390367-361c6d9f38f4', '1504280390367-361c6d9f38f4', '1504280390367-361c6d9f38f4', '1504280390367-361c6d9f38f4'],
  'leather crossbody bag': ['1584917865442-de89df76afd3', '1584917865442-de89df76afd3', '1584917865442-de89df76afd3', '1584917865442-de89df76afd3'],
  'wrist watch': ['1524805444758-089113d48a6d', '1524805444758-089113d48a6d', '1524805444758-089113d48a6d', '1524805444758-089113d48a6d'],
  'wireless charger': ['1591290619762-30ffd88ca121', '1591290619762-30ffd88ca121', '1591290619762-30ffd88ca121', '1591290619762-30ffd88ca121'],
  'bookshelf speakers': ['1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1', '1608043152269-423dbba4e7e1'],
  'kids sneakers': ['1560343090-f0409e92791a', '1560343090-f0409e92791a', '1560343090-f0409e92791a', '1560343090-f0409e92791a']
};

function img(query, seedFallback, index) {
  const ids = IMAGE_IDS[query];
  if (ids && ids.length) {
    const id = ids[index % ids.length];
    return `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=800&q=80`;
  }
  // Safety net: should not normally trigger since every product below has a mapped query.
  return `https://picsum.photos/seed/${encodeURIComponent(seedFallback)}/600/600`;
}

/**
 * Gives every color its own picture instead of them all defaulting to the same photo.
 * Reuses the product's own already-curated, verified-reachable photos (the same ones in its
 * `images` gallery) rather than fetching new ones — cycling through them so, for example, a
 * 3-color product's 1st/2nd/3rd colors line up with its 1st/2nd/3rd gallery photos. This is
 * seed/demo data, so it's "a real photo of this product" per color rather than a guaranteed
 * exact match for e.g. "Rose Gold" — swap in real per-color photos via the admin dashboard's
 * product-edit "Color images" section once you have actual photography for each color.
 */
function buildColorImages(colors, images) {
  if (!colors || !colors.length || !images || !images.length) return [];
  return colors.map((color, i) => ({ color, image: images[i % images.length] }));
}

const CATEGORY_DEFS = [
  { name: 'Electronics', description: 'Phones, laptops, audio and everyday tech.' },
  { name: 'Fashion', description: 'Clothing and accessories for every style.' },
  { name: 'Men', description: "Men's clothing and accessories." },
  { name: 'Women', description: "Women's clothing and accessories." },
  { name: 'Shoes', description: 'Sneakers, boots, sandals and more.' },
  { name: 'Home & Kitchen', description: 'Everything for a well-equipped home.' },
  { name: 'Beauty', description: 'Skincare, haircare and personal care.' },
  { name: 'Sports', description: 'Gear for training, running and outdoor fun.' },
  { name: 'Accessories', description: 'Bags, watches, jewelry and add-ons.' },
  { name: 'Computers', description: 'Laptops, monitors, peripherals and parts.' },
  { name: 'Mobile', description: 'Smartphones and mobile accessories.' },
  { name: 'Gaming', description: 'Consoles, peripherals and gaming gear.' },
  { name: 'Furniture', description: 'Chairs, desks and home furnishings.' }
];

const BRANDS = ['Nordic', 'Vantra', 'Orbis', 'Lumen', 'Kestrel', 'Alto', 'Meridian', 'Pulse', 'Arcade', 'Halcyon'];

function rand(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function pick(arr, n) {
  const shuffled = [...arr].sort(() => 0.5 - Math.random());
  return shuffled.slice(0, n);
}
function money(n) { return Math.round(n * 100) / 100; }

const PRODUCT_DEFS = [
  { name: 'Wireless Over-Ear Headphones', cat: 'Electronics', price: 129.99, colors: ['Black', 'White', 'Blue'], sizes: [], query: 'wireless headphones' },
  { name: 'Noise-Cancelling Earbuds', cat: 'Electronics', price: 89.99, colors: ['Black', 'White'], sizes: [], query: 'wireless earbuds' },
  { name: 'Smart Fitness Watch', cat: 'Electronics', price: 199.99, colors: ['Black', 'Silver', 'Rose Gold'], sizes: [], query: 'smart watch' },
  { name: 'Fitness Tracker Band', cat: 'Electronics', price: 49.99, colors: ['Black', 'Blue', 'Pink'], sizes: [], query: 'fitness band' },
  { name: '15-inch Gaming Laptop', cat: 'Computers', price: 1299.0, colors: ['Black'], sizes: [], query: 'gaming laptop' },
  { name: 'Ultrabook 14" Laptop', cat: 'Computers', price: 899.0, colors: ['Silver', 'Space Gray'], sizes: [], query: 'ultrabook laptop' },
  { name: 'Flagship Smartphone', cat: 'Mobile', price: 999.0, colors: ['Black', 'Blue', 'White'], sizes: ['128GB', '256GB'], query: 'smartphone' },
  { name: 'Budget Smartphone', cat: 'Mobile', price: 249.0, colors: ['Black', 'Green'], sizes: ['64GB', '128GB'], query: 'android phone' },
  { name: 'Running Shoes', cat: 'Shoes', price: 84.99, colors: ['Black', 'White', 'Red'], sizes: ['39', '40', '41', '42', '43', '44'], query: 'running shoes' },
  { name: 'Premium Casual Sneakers', cat: 'Shoes', price: 74.99, colors: ['Black', 'White', 'Red', 'Blue'], sizes: ['39', '40', '41', '42', '43', '44'], query: 'casual sneakers' },
  { name: 'Formal Leather Shoes', cat: 'Shoes', price: 109.0, colors: ['Black', 'Brown'], sizes: ['40', '41', '42', '43', '44'], query: 'formal leather shoes' },
  { name: 'Hiking Boots', cat: 'Shoes', price: 129.0, colors: ['Brown', 'Black'], sizes: ['40', '41', '42', '43', '44', '45'], query: 'hiking boots' },
  { name: 'Everyday Backpack', cat: 'Accessories', price: 59.99, colors: ['Black', 'Gray', 'Navy'], sizes: [], query: 'backpack' },
  { name: 'Ergonomic Office Chair', cat: 'Furniture', price: 219.0, colors: ['Black', 'Gray'], sizes: [], query: 'office chair' },
  { name: 'Standing Desk', cat: 'Furniture', price: 349.0, colors: ['Oak', 'White', 'Black'], sizes: [], query: 'standing desk' },
  { name: 'Mechanical Keyboard', cat: 'Gaming', price: 99.99, colors: ['Black', 'White'], sizes: [], query: 'mechanical keyboard' },
  { name: 'Wireless Gaming Mouse', cat: 'Gaming', price: 59.99, colors: ['Black', 'White'], sizes: [], query: 'gaming mouse' },
  { name: 'Gaming Controller', cat: 'Gaming', price: 64.99, colors: ['Black', 'White', 'Blue'], sizes: [], query: 'game controller' },
  { name: 'Portable Bluetooth Speaker', cat: 'Electronics', price: 69.99, colors: ['Black', 'Red', 'Teal'], sizes: [], query: 'bluetooth speaker' },
  { name: 'Mirrorless Digital Camera', cat: 'Electronics', price: 649.0, colors: ['Black', 'Silver'], sizes: [], query: 'mirrorless camera' },
  { name: '10.5" Tablet', cat: 'Electronics', price: 329.0, colors: ['Space Gray', 'Silver'], sizes: ['64GB', '256GB'], query: 'tablet computer' },
  { name: 'Lightweight Rain Jacket', cat: 'Men', price: 79.99, colors: ['Black', 'Navy', 'Olive'], sizes: ['S', 'M', 'L', 'XL'], query: 'rain jacket men' },
  { name: 'Polarized Sunglasses', cat: 'Accessories', price: 39.99, colors: ['Black', 'Tortoise'], sizes: [], query: 'sunglasses' },
  { name: 'Insulated Water Bottle', cat: 'Sports', price: 24.99, colors: ['Black', 'Blue', 'Pink', 'Green'], sizes: ['500ml', '750ml'], query: 'water bottle' },
  { name: 'True Wireless Earbuds Pro', cat: 'Electronics', price: 149.99, colors: ['Black', 'White'], sizes: [], query: 'earbuds pro' },
  { name: 'LED Desk Lamp', cat: 'Home & Kitchen', price: 34.99, colors: ['White', 'Black'], sizes: [], query: 'desk lamp' },
  { name: 'High-Speed Blender', cat: 'Home & Kitchen', price: 79.99, colors: ['Black', 'Red', 'White'], sizes: [], query: 'kitchen blender' },
  { name: '27" 4K Monitor', cat: 'Computers', price: 329.0, colors: ['Black'], sizes: [], query: '4k monitor' },
  { name: 'Portable Power Bank 20000mAh', cat: 'Electronics', price: 44.99, colors: ['Black', 'White'], sizes: [], query: 'power bank' },
  { name: 'Classic Cotton T-Shirt', cat: 'Men', price: 19.99, colors: ['Black', 'White', 'Gray', 'Navy'], sizes: ['S', 'M', 'L', 'XL', 'XXL'], query: 'cotton t-shirt' },
  { name: 'Pullover Hoodie', cat: 'Men', price: 44.99, colors: ['Black', 'Gray', 'Maroon'], sizes: ['S', 'M', 'L', 'XL'], query: 'pullover hoodie' },
  { name: 'Slim Fit Jeans', cat: 'Men', price: 54.99, colors: ['Blue', 'Black', 'Gray'], sizes: ['30', '32', '34', '36', '38'], query: 'slim fit jeans' },
  { name: "Women's Floral Dress", cat: 'Women', price: 64.99, colors: ['Red', 'Blue', 'Yellow'], sizes: ['XS', 'S', 'M', 'L', 'XL'], query: 'floral dress' },
  { name: "Women's Denim Jacket", cat: 'Women', price: 69.99, colors: ['Blue', 'Black'], sizes: ['XS', 'S', 'M', 'L', 'XL'], query: 'denim jacket women' },
  { name: "Women's Yoga Leggings", cat: 'Women', price: 34.99, colors: ['Black', 'Gray', 'Purple'], sizes: ['XS', 'S', 'M', 'L', 'XL'], query: 'yoga leggings' },
  { name: '55" Smart TV', cat: 'Electronics', price: 549.0, colors: ['Black'], sizes: [], query: 'smart tv' },
  { name: 'Drip Coffee Maker', cat: 'Home & Kitchen', price: 59.99, colors: ['Black', 'Silver'], sizes: [], query: 'coffee maker' },
  { name: 'Digital Air Fryer', cat: 'Home & Kitchen', price: 89.99, colors: ['Black', 'White'], sizes: [], query: 'air fryer' },
  { name: 'Non-Stick Cookware Set', cat: 'Home & Kitchen', price: 119.0, colors: ['Black', 'Red'], sizes: [], query: 'cookware set' },
  { name: 'Memory Foam Pillow', cat: 'Home & Kitchen', price: 29.99, colors: ['White'], sizes: [], query: 'memory foam pillow' },
  { name: 'Skincare Gift Set', cat: 'Beauty', price: 49.99, colors: [], sizes: [], query: 'skincare set' },
  { name: 'Professional Hair Dryer', cat: 'Beauty', price: 54.99, colors: ['Black', 'Rose Gold'], sizes: [], query: 'hair dryer' },
  { name: 'Electric Shaver', cat: 'Beauty', price: 64.99, colors: ['Black', 'Silver'], sizes: [], query: 'electric shaver' },
  { name: 'Yoga Mat', cat: 'Sports', price: 29.99, colors: ['Purple', 'Blue', 'Black', 'Teal'], sizes: [], query: 'yoga mat' },
  { name: 'Adjustable Dumbbell Set', cat: 'Sports', price: 149.0, colors: ['Black'], sizes: [], query: 'dumbbell set' },
  { name: 'Camping Tent (2-Person)', cat: 'Sports', price: 99.99, colors: ['Green', 'Orange'], sizes: [], query: 'camping tent' },
  { name: 'Leather Crossbody Bag', cat: 'Accessories', price: 74.99, colors: ['Black', 'Brown', 'Tan'], sizes: [], query: 'leather crossbody bag' },
  { name: 'Automatic Wrist Watch', cat: 'Accessories', price: 189.0, colors: ['Silver', 'Gold', 'Black'], sizes: [], query: 'wrist watch' },
  { name: 'Wireless Charging Pad', cat: 'Electronics', price: 29.99, colors: ['Black', 'White'], sizes: [], query: 'wireless charger' },
  { name: 'Mesh Office Chair', cat: 'Furniture', price: 159.0, colors: ['Black', 'Gray'], sizes: [], query: 'mesh office chair' },
  { name: 'Bookshelf Speaker Pair', cat: 'Electronics', price: 179.0, colors: ['Black', 'Walnut'], sizes: [], query: 'bookshelf speakers' },
  { name: "Kids' Light-Up Sneakers", cat: 'Shoes', price: 39.99, colors: ['Pink', 'Blue'], sizes: ['28', '30', '32', '34'], query: 'kids sneakers' }
];

async function run() {
  await connectDB();
  console.log('[seed] clearing existing data...');
  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Product.deleteMany({}),
    Cart.deleteMany({}),
    Order.deleteMany({}),
    Review.deleteMany({}),
    Coupon.deleteMany({}),
    Setting.deleteMany({}),
    JobPosting.deleteMany({}),
    JobApplication.deleteMany({}),
    Warehouse.deleteMany({}),
    Rider.deleteMany({}),
    require('../models/Attendance').deleteMany({}),
    require('../models/Shift').deleteMany({}),
    require('../models/StockMovement').deleteMany({}),
    require('../models/StockAlert').deleteMany({}),
    require('../models/ReturnRequest').deleteMany({})
  ]);

  console.log('[seed] creating settings...');
  await Setting.create({
    key: 'store',
    storeName: process.env.STORE_NAME || 'Veylo',
    storeEmail: process.env.STORE_EMAIL || 'support@veylo.example',
    storePhone: process.env.STORE_PHONE || '+1 (555) 010-2938',
    storeAddress: process.env.STORE_ADDRESS || '48 Market Row, Portland, OR 97201'
  });

  console.log('[seed] creating categories...');
  const categories = await Category.insertMany(
    CATEGORY_DEFS.map((c) => ({
      name: c.name,
      slug: slugify(c.name),
      description: c.description,
      image: img(c.name, slugify(c.name))
    }))
  );
  const catByName = Object.fromEntries(categories.map((c) => [c.name, c]));

  console.log('[seed] creating demo users...');
  const demoPassword = 'Passw0rd!';
  const [admin, manager, staff, customer, customer2] = await Promise.all([
    User.create({ name: 'Ava Administrator', email: 'admin@veylo.example', password: demoPassword, phone: '+15550001111', role: 'admin', isEmailVerified: true }),
    User.create({ name: 'Marcus Manager', email: 'manager@veylo.example', password: demoPassword, phone: '+15550002222', role: 'manager', isEmailVerified: true }),
    User.create({ name: 'Sofia Staff', email: 'staff@veylo.example', password: demoPassword, phone: '+15550003333', role: 'staff', isEmailVerified: true }),
    User.create({
      name: 'Casey Customer',
      email: 'customer@veylo.example',
      password: demoPassword,
      phone: '+15550004444',
      role: 'customer',
      isEmailVerified: true,
      addresses: [{ label: 'Home', street: '221 Baker Street', city: 'Springfield', state: 'IL', postalCode: '62701', country: 'USA', isDefault: true }]
    }),
    User.create({ name: 'Jordan Buyer', email: 'jordan@veylo.example', password: demoPassword, phone: '+15550005555', role: 'customer', isEmailVerified: true })
  ]);
  await Promise.all([admin, manager, staff, customer, customer2].map((u) => Cart.create({ user: u._id, items: [] })));

  console.log('[seed] creating products...');
  const products = [];
  for (let i = 0; i < PRODUCT_DEFS.length; i++) {
    const def = PRODUCT_DEFS[i];
    const category = catByName[def.cat] || categories[0];
    const brand = BRANDS[i % BRANDS.length];
    const hasDiscount = Math.random() < 0.4;
    const discountPrice = hasDiscount ? money(def.price * (1 - rand(10, 40) / 100)) : null;
    const images = [0, 1, 2, 3].map((n) => img(def.query, `${slugify(def.name)}-${n}`, n));

    let variants = [];
    if (def.colors.length && def.sizes.length) {
      for (const c of def.colors) for (const s of def.sizes) variants.push({ color: c, size: s, stock: rand(0, 40), sku: generateSku('VAR') });
    }
    const totalStock = variants.length ? variants.reduce((s, v) => s + v.stock, 0) : rand(0, 60);

    const product = new Product({
      name: def.name,
      slug: slugify(def.name) + '-' + Math.random().toString(36).slice(2, 6),
      description: `${def.name} from ${brand}. Built for everyday reliability with thoughtful details, durable materials, and a design that fits right into modern life. Backed by Veylo's standard warranty and easy 14-day returns.`,
      shortDescription: `${brand} ${def.name.toLowerCase()} — a customer favorite.`,
      price: def.price,
      discountPrice,
      category: category._id,
      brand,
      sku: generateSku('PRD'),
      stock: totalStock,
      images,
      colorImages: buildColorImages(def.colors, images),
      colors: def.colors,
      sizes: def.sizes,
      variants,
      specifications: [
        { key: 'Brand', value: brand },
        { key: 'Category', value: def.cat },
        { key: 'Warranty', value: '12 months limited warranty' }
      ],
      tags: [def.cat.toLowerCase(), brand.toLowerCase(), ...def.query.split(' ')],
      rating: money(rand(30, 50) / 10),
      numReviews: rand(0, 120),
      isFeatured: i % 6 === 0,
      isBestSeller: i % 5 === 0,
      isNewArrival: i % 4 === 0,
      soldCount: rand(0, 400)
    });
    products.push(product);
  }
  await Product.insertMany(products);
  console.log(`[seed] created ${products.length} products`);

  console.log('[seed] creating coupons...');
  await Coupon.insertMany([
    { code: 'WELCOME10', discountType: 'percentage', discountValue: 10, minOrderAmount: 0, expiryDate: new Date(Date.now() + 90 * 86400000), usageLimit: 1000 },
    { code: 'SAVE20', discountType: 'percentage', discountValue: 20, minOrderAmount: 100, maxDiscount: 50, expiryDate: new Date(Date.now() + 60 * 86400000), usageLimit: 500 },
    { code: 'FLAT15', discountType: 'fixed', discountValue: 15, minOrderAmount: 50, expiryDate: new Date(Date.now() + 30 * 86400000), usageLimit: 200 }
  ]);

  console.log('[seed] creating a sample delivered order for the demo customer...');
  const sampleProducts = await Product.find().limit(3);
  const items = sampleProducts.map((p) => {
    const unitPrice = p.discountPrice || p.price;
    return {
      product: p._id,
      name: p.name,
      image: p.images[0],
      color: p.colors[0] || '',
      size: p.sizes[0] || '',
      quantity: rand(1, 2),
      unitPrice,
      lineTotal: 0
    };
  });
  items.forEach((i) => { i.lineTotal = money(i.unitPrice * i.quantity); });
  const subtotal = money(items.reduce((s, i) => s + i.lineTotal, 0));
  const shippingFee = subtotal >= 75 ? 0 : 6.99;
  const tax = money(subtotal * 0.07);
  const total = money(subtotal + shippingFee + tax);

  const deliveredOrder = await Order.create({
    orderNumber: generateOrderNumber(),
    trackingNumber: generateTrackingNumber(),
    customer: customer._id,
    items,
    shippingAddress: {
      fullName: customer.name, email: customer.email, phone: customer.phone,
      street: '221 Baker Street', city: 'Springfield', state: 'IL', postalCode: '62701', country: 'USA'
    },
    paymentMethod: 'cod',
    paymentStatus: 'paid',
    status: 'delivered',
    statusHistory: [
      { status: 'pending', note: 'Order placed' },
      { status: 'confirmed', note: 'Payment confirmed' },
      { status: 'shipped', note: 'Package shipped' },
      { status: 'delivered', note: 'Delivered to customer' }
    ],
    subtotal, discountAmount: 0, shippingFee, tax, total
  });

  // A pending order too, for testing the order-management flow
  const pendingItems = [items[0]];
  const pSubtotal = pendingItems[0].lineTotal;
  await Order.create({
    orderNumber: generateOrderNumber(),
    trackingNumber: generateTrackingNumber(),
    customer: customer2._id,
    items: pendingItems,
    shippingAddress: { fullName: customer2.name, email: customer2.email, phone: customer2.phone, street: '10 Downing Ave', city: 'Metropolis', state: 'NY', postalCode: '10001', country: 'USA' },
    paymentMethod: 'cod',
    paymentStatus: 'unpaid',
    status: 'pending',
    statusHistory: [{ status: 'pending', note: 'Order placed' }],
    subtotal: pSubtotal, discountAmount: 0, shippingFee: pSubtotal >= 75 ? 0 : 6.99, tax: money(pSubtotal * 0.07),
    total: money(pSubtotal + (pSubtotal >= 75 ? 0 : 6.99) + pSubtotal * 0.07)
  });

  console.log('[seed] adding a sample review...');
  await Review.create({
    product: sampleProducts[0]._id,
    user: customer._id,
    order: deliveredOrder._id,
    rating: 5,
    title: 'Exactly as described',
    text: 'Great quality and arrived quickly. Would buy again!'
  });
  await Product.findByIdAndUpdate(sampleProducts[0]._id, { $inc: { numReviews: 0 } });

  // Demo hiring: one open position + a couple of sample applications so the Hiring ->
  // Applications review screen isn't empty. (No CV file for seeded ones.)
  const demoPosting = await JobPosting.create({
    isOpen: true,
    title: 'Warehouse & Order Fulfilment Staff',
    employmentType: 'full-time',
    location: 'On-site',
    description: 'Pick, pack and dispatch customer orders accurately and on time.',
    requirements: 'Attention to detail, ability to lift 15kg, basic smartphone/computer skills.'
  });
  await JobApplication.create([
    { name: 'Ayesha Khan', email: 'ayesha.demo@example.com', phone: '+92 300 0000001', address: 'Bahawalpur', experience: '2 years in retail', education: 'Intermediate', coverLetter: 'I am hardworking and a quick learner.', posting: demoPosting._id, position: demoPosting.title, employmentType: 'full-time' },
    { name: 'Bilal Ahmed', email: 'bilal.demo@example.com', phone: '+92 300 0000002', address: 'Multan', experience: '1 year packing', education: 'BCom', posting: demoPosting._id, position: demoPosting.title, employmentType: 'full-time', status: 'shortlisted' }
  ]);

  // Demo warehouse + rider so Warehouses / Riders pages aren't empty.
  await Warehouse.create({ name: 'Main Warehouse', code: 'WH1', address: 'Bahawalpur, Punjab' });
  await Rider.create([
    { name: 'Usman Tariq', phone: '+92 300 1111111', vehicle: 'Motorbike' },
    { name: 'Hamza Sheikh', phone: '+92 300 2222222', vehicle: 'Van' }
  ]);

  console.log('[seed] done!\n');
  console.log('Demo accounts (password for all: Passw0rd!):');
  console.log('  admin@veylo.example');
  console.log('  manager@veylo.example');
  console.log('  staff@veylo.example');
  console.log('  customer@veylo.example');
  console.log('  jordan@veylo.example');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('[seed] failed:', err);
  process.exit(1);
});
