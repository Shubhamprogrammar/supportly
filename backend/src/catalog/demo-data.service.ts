import { Injectable, Logger } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { AiClient } from '../ai/ai-client.service.js';
import type { Database } from '../db/database.js';
import { cannedReplies, customers, type OrderStatus, orders, type Store } from '../db/schema.js';
import { CatalogService, type ProductInput } from './catalog.service.js';
import { toMinor } from './views.js';

const PRODUCTS: ProductInput[] = [
  ['TRX-9', 'Trail Runner X', 'Running shoes', 2499, 'Lightweight trail running shoe with a grippy outsole. Breathable mesh upper. Sizes UK 6-11.', 24],
  ['CLD-2', 'Cloud Walk Sneakers', 'Sneakers', 1899, 'Everyday sneakers with memory-foam insoles. White, black and grey.', 40],
  ['MRT-5', 'Marathon Pro 5', 'Running shoes', 5499, 'Carbon-plate road racing shoe for half and full marathons.', 6],
  ['KDS-1', 'Kids Velcro Runner', 'Kids shoes', 999, 'Easy velcro strap shoes for kids aged 4-10. Washable.', 30],
  ['FRM-3', 'Formal Oxford Leather', 'Formal shoes', 3299, 'Genuine leather Oxford shoes, brown and black. Resoleable.', 12],
  ['SND-4', 'Comfort Sandals', 'Sandals', 799, 'Cushioned sandals with adjustable straps for daily wear.', 55],
  ['FLP-1', 'Beach Flip-Flops', 'Sandals', 349, 'Waterproof rubber flip-flops.', 0],
  ['HKB-7', 'Himalaya Hiking Boots', 'Boots', 4299, 'Waterproof hiking boots with ankle support, tested for monsoon treks.', 9],
  ['WIN-2', 'Winter Ankle Boots', 'Boots', 3799, 'Fleece-lined ankle boots for cold weather.', 3],
  ['GYM-6', 'Gym Trainer Flex', 'Training shoes', 2199, 'Flat, stable trainer for weightlifting and gym workouts.', 18],
  ['YGM-1', 'Yoga Mat Pro', 'Accessories', 1299, '6 mm non-slip yoga mat with carry strap.', 25],
  ['SCK-3', 'Running Socks (3 pairs)', 'Accessories', 499, 'Moisture-wicking cushioned running socks, pack of three.', 80],
  ['INS-1', 'Orthotic Insoles', 'Accessories', 899, 'Arch-support insoles for flat feet. Cut to size.', 34],
  ['CLN-1', 'Shoe Cleaning Kit', 'Accessories', 599, 'Brush, foam cleaner and protector spray for sneakers.', 21],
  ['BAG-2', 'Sports Duffel Bag', 'Bags', 1599, '40 L duffel with a separate shoe compartment.', 14],
  ['TSH-4', 'Dri-Fit Running T-Shirt', 'Apparel', 899, 'Quick-dry running t-shirt. Sizes S-XXL.', 60],
  ['SHR-2', 'Running Shorts', 'Apparel', 749, 'Lightweight shorts with zip pocket.', 45],
  ['JKT-1', 'Windcheater Jacket', 'Apparel', 2499, 'Water-resistant, packable windcheater.', 7],
  ['CAP-1', 'Running Cap', 'Apparel', 399, 'Breathable cap with reflective trim.', 50],
  ['LCE-1', 'Replacement Laces', 'Accessories', 149, 'Flat laces, 120 cm, five colours.', 100],
  ['SLP-1', 'Home Slippers', 'Sandals', 449, 'Soft indoor slippers.', 38],
  ['WLK-8', 'Daily Walker 8', 'Walking shoes', 2799, 'Walking shoes with extra-wide fit option and slip-resistant sole.', 16],
  ['SPK-1', 'Track Spikes', 'Running shoes', 3199, 'Sprint spikes for track athletics, removable pins.', 5],
  ['WTR-1', 'Steel Water Bottle', 'Accessories', 549, '750 ml insulated steel bottle.', 70],
].map(([sku, title, category, price, description, stock]) => ({
  sku: sku as string,
  title: title as string,
  category: category as string,
  price: price as number,
  description: description as string,
  stock: stock as number,
}));

const CUSTOMERS = [
  ['asha.verma@example.com', 'Asha Verma', 'Pune', '411001'],
  ['rahul.mehta@example.com', 'Rahul Mehta', 'Mumbai', '400050'],
  ['priya.nair@example.com', 'Priya Nair', 'Kochi', '682016'],
  ['arjun.singh@example.com', 'Arjun Singh', 'Delhi', '110017'],
  ['neha.gupta@example.com', 'Neha Gupta', 'Jaipur', '302001'],
  ['vikram.rao@example.com', 'Vikram Rao', 'Bengaluru', '560034'],
  ['sana.khan@example.com', 'Sana Khan', 'Hyderabad', '500034'],
  ['rohit.das@example.com', 'Rohit Das', 'Kolkata', '700019'],
  ['meera.iyer@example.com', 'Meera Iyer', 'Chennai', '600020'],
  ['karan.joshi@example.com', 'Karan Joshi', 'Ahmedabad', '380015'],
  ['ananya.roy@example.com', 'Ananya Roy', 'Guwahati', '781005'],
  ['test@example.com', 'Test Shopper', 'Navi Mumbai', '400703'],
];

const STATUSES: OrderStatus[] = ['delivered', 'delivered', 'shipped', 'confirmed', 'pending', 'delivered', 'cancelled'];
const CARRIERS = ['BlueDart', 'Delhivery', 'Ekart', 'DTDC'];

export const DEMO_POLICIES: Array<{ title: string; text: string }> = [
  {
    title: 'Returns and refunds policy',
    text: `# Returns and refunds

## Return window
You can return most items within 30 days of delivery. Items must be unused, with tags and the original box.

## Items that cannot be returned
- Socks, insoles and other hygiene products cannot be returned once opened.
- Items bought in a clearance sale can only be exchanged for a different size, not refunded.
- Gift cards cannot be returned.

## How refunds work
Refunds go back to the original payment method within 5-7 working days after we receive and check the item. For cash on delivery orders, we refund to a bank account or UPI ID you give us.

## Damaged or wrong items
If an item arrives damaged or you received the wrong item, tell us within 48 hours of delivery with a photo. We will send a free replacement or a full refund, and arrange a free pickup.

## Exchanges
Size exchanges are free once per order. We pick up the old pair and deliver the new size together.`,
  },
  {
    title: 'Shipping and delivery',
    text: `# Shipping and delivery

## Delivery times
Orders are packed within 1 working day. Delivery takes 2-4 working days to metro cities and 4-7 working days elsewhere in India.

## Shipping charges
Shipping is free on orders above Rs 999. Below that, a flat Rs 79 shipping fee applies.

## Cash on delivery
Cash on delivery (COD) is available for orders up to Rs 5000. A Rs 49 COD fee applies.

## Tracking
You get a tracking link by SMS and email when your order ships. Our delivery partners are BlueDart, Delhivery, Ekart and DTDC.

## Changing your address
You can change the delivery address before the order ships by contacting support. After it ships, the courier can't change it.

## Cancellations
You can cancel an order any time before it ships, for a full refund. Once shipped, you can refuse delivery or return it after delivery.`,
  },
  {
    title: 'Sizing guide and FAQ',
    text: `# Sizing guide

## Shoe sizes
Our shoes use UK sizes. UK 7 is EU 41 and US 8 for men. Running shoes fit true to size; if you are between sizes, choose the larger size.

## Wide feet
The Daily Walker 8 comes in an extra-wide fit. Most other models have a standard fit.

# Frequently asked questions

## Do you have a physical store?
No, we are online only.

## How do I care for my running shoes?
Clean them with a soft brush and mild soap. Don't put them in a washing machine or dryer.

## Do you offer a warranty?
Shoes have a 6-month warranty against manufacturing defects such as sole separation. Normal wear is not covered.

## Payment methods
We accept UPI, credit and debit cards, net banking and cash on delivery.`,
  },
];

/** Sample catalogue, customers, orders and policies so a new store can try everything at once. */
@Injectable()
export class DemoDataService {
  private readonly logger = new Logger(DemoDataService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly ai: AiClient,
  ) {}

  async seed(store: Store): Promise<void> {
    await this.catalog.upsertProducts(store, PRODUCTS);

    const people = await this.db
      .insert(customers)
      .values(CUSTOMERS.map(([email, name]) => ({ storeId: store.id, email, name })))
      .returning();

    const day = 86_400_000;
    const now = Date.now();
    const rows = Array.from({ length: 40 }, (_, i) => {
      const person = people[i % people.length];
      const [, , city, pincode] = CUSTOMERS[i % CUSTOMERS.length];
      const status = STATUSES[i % STATUSES.length];
      const daysAgo = status === 'pending' ? 0 : status === 'confirmed' ? 1 : status === 'shipped' ? 3 : 5 + (i % 40);
      const placedAt = new Date(now - daysAgo * day - (i % 7) * 3_600_000);
      const picks = [PRODUCTS[i % PRODUCTS.length], ...(i % 3 === 0 ? [PRODUCTS[(i * 7) % PRODUCTS.length]] : [])];
      const items = picks.map((p) => ({ sku: p.sku, title: p.title, quantity: 1 + (i % 4 === 0 ? 1 : 0), priceMinor: toMinor(p.price) }));
      const shipped = status === 'shipped' || status === 'delivered';
      return {
        storeId: store.id,
        customerId: person.id,
        customerEmail: person.email!,
        orderNumber: String(1001 + i),
        status,
        paymentStatus: (i % 5 === 0 ? 'cod' : 'paid') as 'cod' | 'paid',
        totalMinor: items.reduce((s, it) => s + it.priceMinor * it.quantity, 0),
        currency: store.currency,
        items,
        shippingAddress: { name: person.name ?? undefined, city, pincode, country: 'India' },
        carrier: shipped ? CARRIERS[i % CARRIERS.length] : null,
        trackingNumber: shipped ? `TRK${100000 + i * 37}` : null,
        trackingUrl: shipped ? `https://track.example.com/TRK${100000 + i * 37}` : null,
        placedAt,
        shippedAt: shipped ? new Date(placedAt.getTime() + day) : null,
        deliveredAt: status === 'delivered' ? new Date(placedAt.getTime() + 3 * day) : null,
        cancelledAt: status === 'cancelled' ? new Date(placedAt.getTime() + 3_600_000) : null,
      };
    });
    await this.db.insert(orders).values(rows);

    await this.db.insert(cannedReplies).values([
      { storeId: store.id, title: 'Greeting', body: 'Hi! Thanks for reaching out, I am looking into this for you now.' },
      { storeId: store.id, title: 'Ask for photo', body: 'Sorry about that! Could you share a photo of the item and the packaging? We will sort it out right away.' },
      { storeId: store.id, title: 'Replacement sent', body: 'I have arranged a free replacement. You will get a tracking link by SMS and email within 24 hours.' },
      { storeId: store.id, title: 'Closing', body: 'Glad I could help! Is there anything else you need?' },
    ]);

    // Policies for the AI. Best-effort: the store works without them if the AI service is down.
    for (const doc of DEMO_POLICIES) {
      await this.ai.addText(store.id, doc.title, doc.text).catch((error: Error) => {
        this.logger.warn(`demo policy "${doc.title}" not indexed: ${error.message}`);
      });
    }
    this.logger.log(`demo data seeded for store ${store.id}`);
  }
}
