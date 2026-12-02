---
title: Building a fast order book in Rust
description: Build a price-time matching loop, with benchmarks!
category: Engineering notes
author: Vitor Moreno
---

An order book is only called that because back in the day, people used to write their orders in a physical book, times have changed, and now order books are completely electronic, but how do they work? In this article, we’ll explore how an electronic order book is built from the ground up, with speed in mind.

## The rules

We’re building a price-time priority order book, so we’ll follow a few rules.

1. We have two sides to the book, bids (buy orders) and asks (sell orders).
2. Each side has price levels (that’s the price priority part). Higher bids go first, and lower asks go first. When a bid comes in, it tries to match against the lowest ask within its limit. When an ask comes in, it tries the highest bid within its limit.
3. Each price level needs to be a FIFO queue (...and that’s the time priority part. Whoever gets there first trades first!).

Say Ana offers three units at 100, Bruno offers four at 100 just after her, and Carla offers two at 101. If I want five units and I’m willing to pay up to 100, I get three from Ana and two from Bruno. Bruno keeps his place with two units left. Carla’s still waiting at 101.

## Picking the right data structures

If we’d like our engine to be fast, we need the right data structures for the job. For my order book, I picked Rust’s `BTreeMap` to hold the price levels and `VecDeque` for my FIFO queue.

The initial struct would look something like this, along with the types we’ll use in the matching loop.

```rust
use std::collections::{BTreeMap, VecDeque};

enum Side { Buy, Sell }

struct Order {
    id: u64,
    remaining: u64,
}

struct Fill {
    maker_id: u64,
    price: u64,
    quantity: u64,
}

#[derive(Default)]
struct Book {
    bids: BTreeMap<u64, VecDeque<Order>>,
    asks: BTreeMap<u64, VecDeque<Order>>,
}
```

**`BTreeMap`** helps us keep our price levels sorted from smallest to largest. I’m storing prices as `u64`. There are a couple of reasons for this.

- `BTreeMap` requires a key that implements `Ord`. The built-in floating-point types don’t implement it.
- More importantly, I can represent prices exactly as a whole number of ticks. A tick is the smallest price increment for the instrument.

If the tick is one cent, $1.10 can be stored as 110 cents. I’d parse the decimal input into cents directly and reject prices that fall between ticks. To display the price again, we can split it into dollars and cents with `format!("{}.{:02}", ticks / 100, ticks % 100)`.

Performance-wise, the operations we’ll do most on the map are inserts, removals, and lookups. These are all O(log n), where n is the number of distinct prices.

**`VecDeque`**. Why use this instead of a regular `Vec`?

TL;DR is the cost of removing the first order. `Vec::push` is amortized O(1), but to remove the first element of a `Vec`, it has to shift every subsequent element to the left. That’s O(n). A `VecDeque` uses a ring buffer, so it can remove the first order in O(1) by moving the head. Adding to the back is amortized O(1) because the buffer occasionally needs to grow.

## Build the loop

Pick a side of the book to trade against. Find its best price and check it against the incoming limit. At that price, take the smaller of the incoming quantity and the quantity at the front of the queue. Remove a maker only when it’s filled, and remove the price only when its queue is empty.

```rust
impl Book {
    fn place(&mut self, side: Side, id: u64, limit: u64, mut qty: u64)
        -> Vec<Fill>
    {
        let (opposite, own) = match side {
            Side::Buy => (&mut self.asks, &mut self.bids),
            Side::Sell => (&mut self.bids, &mut self.asks),
        };
        let mut fills = Vec::new();

        while qty > 0 {
            let best = match side {
                Side::Buy => opposite.keys().next().copied(),
                Side::Sell => opposite.keys().next_back().copied(),
            };
            let Some(price) = best else { break };
            let crosses = match side {
                Side::Buy => price <= limit,
                Side::Sell => price >= limit,
            };
            if !crosses {
                break;
            }

            let queue = opposite.get_mut(&price).unwrap();
            while qty > 0 {
                let Some(maker) = queue.front_mut() else { break };
                let quantity = qty.min(maker.remaining);

                fills.push(Fill { maker_id: maker.id, price, quantity });
                qty -= quantity;
                maker.remaining -= quantity;
                if maker.remaining == 0 {
                    queue.pop_front();
                }
            }
            if queue.is_empty() {
                opposite.remove(&price);
            }
        }

        if qty > 0 {
            own.entry(limit).or_default().push_back(Order { id, remaining: qty });
        }
        fills
    }
}
```

The line I like here is `opposite.keys().next_back()`. A sell needs the highest bid, and a buy needs the lowest ask. The same iterator gives me both. So what does Rust actually do when I ask it to start at the back?

I compiled both lookups on x86-64 with Rust 1.92.0 and `-O`. Here are the loops that descend the tree one level at a time. [Full Godbolt output](https://godbolt.org/z/MGj85TYEG)

```asm
; keys().next() follows the leftmost child.
.LBB1_7:
        mov     rcx, qword ptr [rcx + 456]
        inc     rsi
        cmp     rdx, rsi
        jne     .LBB1_7
        mov     rdx, rax

; keys().next_back() follows the rightmost child.
.LBB0_7:
        movzx   edi, word ptr [rcx + 450]
        mov     rcx, qword ptr [rcx + 8*rdi + 456]
        inc     rsi
        cmp     rax, rsi
        jne     .LBB0_7
```

On the way left, Rust loads the child pointer at a fixed offset. On the way right, it reads how many keys are in the node and uses that number to index the last child pointer. There’s a little extra work per level on the right, but both lookups follow a single path. `next_back()` can reach the highest price without scanning or reversing all the keys. The lookup still depends on the height of the tree, and the matching code still has to look up the queue for that price.

Here’s the five-unit buy from the start. Put this inside `main` with the types and loop above to run it.

```rust
let mut book = Book::default();
book.place(Side::Sell, 1, 100, 3); // Ana
book.place(Side::Sell, 2, 100, 4); // Bruno
book.place(Side::Sell, 3, 101, 2); // Carla

let fills = book.place(Side::Buy, 4, 100, 5);
assert_eq!(fills[0].maker_id, 1);
assert_eq!((fills[0].price, fills[0].quantity), (100, 3));
assert_eq!(fills[1].maker_id, 2);
assert_eq!((fills[1].price, fills[1].quantity), (100, 2));
```

## A small optimization

The small example we wrote returns a fresh `Vec<Fill>` every time I call `place`. `Vec::new()`doesn't immediately allocate here, the first fill is where the allocation happens. Despite that, don't really have to allocate on every `place` call that generates a fill.

In Trading Sim, I gave the book a [preallocated trade buffer](https://github.com/hanar3/trading-sim/blob/main/engine/src/book.rs#L52) with room for 32 fills. At the start of each match, I call `self.trades_buffer.clear()`. That sets the length back to zero and keeps the allocated memory (much cheaper than allocating on every `place` call, huh?). I can write the next set of fills into the same space and let the caller borrow them until the next call. If a single order generates more fills than the buffer can hold, the vector grows and keeps that extra capacity for later.

For reference, I tried both versions on the five-unit buy above. On my Apple M4, the fresh vector took **24.0 ns** and the preallocated buffer took **17.7 ns**. That’s about **26% less time** for the same two fills. Preallocating the buffer doesn't cost us much in terms of code-complexity, so I consider that optimization worth doing.

## Canceling an order

When I get a cancellation request, I usually just get the `order_id`. With the data structures we have so far, I’d have to go through the price levels and search their queues to find that order. Turns out there’s a better way to do that!

Let’s add a `HashMap` from order ID to order handle. That gives us an expected O(1) lookup. Once we find the order, we can mark it as cancelled and leave it in its queue until the matcher gets to it. Here’s where we have to wrestle with the borrow checker a bit.

The queue needs the order because that’s how we decide who trades next. The map needs the same order because that’s how we find it by ID. If I put an owned `Order` in the queue, the queue owns it. If I put a copy in the map, marking that copy as cancelled won’t change the one the matcher sees. And a reference into the queue can’t stay valid across operations that mutate it.

This is what `Rc<RefCell<Order>>` buys me. `Rc` means the queue and the map can each own a handle to the **same** order. Cloning a handle bumps a reference count and keeps pointing to that order. `RefCell` means either handle can borrow the order mutably, with the borrowing rules checked at runtime. When cancellation removes the map’s handle, the queue’s handle keeps the order alive long enough for matching to see the cancellation. There’s a heap allocation per order and some bookkeeping here. In exchange, I can cancel by ID without searching a queue or shifting the orders in it.

Replace the imports, `Order`, and `Book` from the first example with these. Keep `Side` and `Fill` as they were. Each incoming order still needs its own unique ID.

```rust
use std::{
    cell::RefCell,
    collections::{BTreeMap, HashMap, VecDeque},
    rc::Rc,
};

type OrderId = u64;
type OrderHandle = Rc<RefCell<Order>>;

#[derive(PartialEq, Eq)]
enum OrderStatus {
    Open,
    Cancelled,
}

struct Order {
    id: OrderId,
    remaining: u64,
    status: OrderStatus,
}

#[derive(Default)]
struct Book {
    bids: BTreeMap<u64, VecDeque<OrderHandle>>,
    asks: BTreeMap<u64, VecDeque<OrderHandle>>,
    orders: HashMap<OrderId, OrderHandle>,
}
```

Now add `cancel_order` inside `impl Book`. We clone the handle from the map so we own it before removing the entry.

```rust
pub fn cancel_order(&mut self, order_id: OrderId) -> Result<(), &'static str> {
    let order_handle = match self.orders.get(&order_id) {
        Some(handle) => handle.clone(),
        None => return Err("Order not found"),
    };

    let mut order = order_handle.borrow_mut();

    if order.status != OrderStatus::Open {
        return Err("Order is not open");
    }

    order.status = OrderStatus::Cancelled;
    self.orders.remove(&order_id);
    Ok(())
}
```

In `place`, we need to check the status every time we reach the front of a queue. If Ana is cancelled, we pop her and try again before calculating any fill. If we fill an open order completely, we remove it from the index as well as the queue. We drop the mutable borrow before popping the handle that gave it to us.

Replace the inner `while qty > 0` with this loop. Keep the empty-level cleanup right after it.

```rust
while qty > 0 {
    let Some(handle) = queue.front() else { break };
    let mut maker = handle.borrow_mut();

    if maker.status == OrderStatus::Cancelled {
        drop(maker);
        queue.pop_front();
        continue;
    }

    let quantity = qty.min(maker.remaining);
    fills.push(Fill { maker_id: maker.id, price, quantity });
    qty -= quantity;
    maker.remaining -= quantity;

    if maker.remaining == 0 {
        self.orders.remove(&maker.id);
        drop(maker);
        queue.pop_front();
    }
}
```

Finally, replace the `if qty > 0` block at the end of `place`. If there’s anything left to put on the book, the queue and the index both get a handle to it.

```rust
if qty > 0 {
    let handle = Rc::new(RefCell::new(Order {
        id,
        remaining: qty,
        status: OrderStatus::Open,
    }));
    own.entry(limit).or_default().push_back(Rc::clone(&handle));
    self.orders.insert(id, handle);
}
```

Let’s try the five-unit buy again. This time Ana cancels first. Bruno sells four, Carla is still asking 101, and the last unit of my buy becomes a bid at 100. Put this in `main` to try it.

```rust
let mut book = Book::default();
book.place(Side::Sell, 1, 100, 3); // Ana
book.place(Side::Sell, 2, 100, 4); // Bruno
book.place(Side::Sell, 3, 101, 2); // Carla

book.cancel_order(1).unwrap();
let fills = book.place(Side::Buy, 4, 100, 5);

assert_eq!(fills.len(), 1);
assert_eq!((fills[0].maker_id, fills[0].price, fills[0].quantity), (2, 100, 4));
assert_eq!(book.bids[&100].front().unwrap().borrow().remaining, 1);
```

The trade-off is that we’ve moved some work to the next match. A cancelled order takes up space in its queue until it reaches the front, and one match might have to pop several cancelled orders before it finds someone to trade with, in a real exchange, that trade-off can increase matching time substantially, so I wouldn't use it in production.

## Benchmark the matching loop

I benchmarked the Trading Sim implementation from `engine/src/book.rs`. The small example above explains the matching rules. The benchmark starts each iteration with a fresh book containing 1,000 bid prices and 1,000 ask prices, with one order for ten units at each price. Resetting the book gives each iteration the same starting state.

```rust
bencher.iter_batched_ref(
    setup_book,
    |book| {
        book.add_limit_order(Side::Buy, black_box(10001), black_box(10))
            .unwrap();
    },
    BatchSize::PerIteration,
);
```

Criterion builds the fixture before timing, lends the closure a mutable reference, and drops the book afterward. The example times a buy that fills one ten-unit ask and removes its empty price level. Vary the price and quantity to see how the cost changes as the engine does more work.

| Operation | Estimate | 95% interval |
| --- | --- | --- |
| Join an existing bid queue | 41.4 ns | 41.2–41.7 ns |
| Partially fill one resting order | 52.3 ns | 51.0–54.1 ns |
| Fill one order and remove its level | 133.6 ns | 130.9–136.5 ns |
| Fill orders across five ask levels | 417.7 ns | 410.0–428.7 ns |
| Cancel one resting order | 28.0 ns | 27.3–28.9 ns |

These are in-process estimates from an Apple M4 running Rust 1.92.0 and Criterion 0.5.1, with 100 samples per case. Each fixture was recently built and likely cache-hot. Some build activity overlapped the run. The intervals describe the benchmark estimates, and the cancellation row covers the call that marks the order cancelled. A later match does the queue cleanup.

Run the same baseline from the Trading Sim checkout. You only need the benchmark process.

```sh
cargo bench -p engine --bench orderbook_benchmark --locked -- --save-baseline insertion-v1
```

The full fill took 133.6 ns, and the five-level sweep took 417.7 ns. Both figures measure the order-book call on this fixture. The sweep makes the engine visit five prices, record five fills, and remove five emptied levels. These cases show how the cost changes with the work the book does. A comparison with a vector or heap would need to run the same workload against both implementations.


## Going beyond

I hope this was a joyful ride, we explored the basics of how a matching engine should work and how to use rust's data-structures to achieve a reasonable time-complexity (as well as how to benchmark it properly). Beyond our order book, there's a few questions left unanswerd on purpose:

- What's the best way for our order book to communicate to the outside world
- How do we reconstruct the book after a catastrophic failure?
- How do we persist trading data?
- How do we display the book in real time?
- How does this order book performed with latency involved? (p50, p75, p95)
- How do we handle load?

I left a link below if you want to explore how I approached some of these problems, I'm still actively playing around with some of these concepts. If you've thought about these problems and feel like sharing your research with me, feel free to reach out on email. 

See you in the next one

[Trading Sim order book](https://github.com/hanar3/trading-sim/blob/1c4ced3276e5d5348901b182fb55db5fdb62f9f6/engine/src/book.rs) · [Benchmark methodology and raw results](https://github.com/hanar3/trading-sim/blob/1c4ced3276e5d5348901b182fb55db5fdb62f9f6/BENCHMARKS.md)
