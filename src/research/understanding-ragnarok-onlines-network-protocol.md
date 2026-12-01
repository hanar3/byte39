---
title: "Understanding Ragnarok Online’s network protocol"
description: "I came back to the game that got me into programming and followed one click from the client to my Rust server."
category: Draft
author: Vitor Moreno
---

I was 14 when I compiled rAthena on Windows and logged into a Ragnarok Online server I was running myself. I’d been playing Ragnarok for years. I wanted to run my own server, and that ended up being how I got into programming.

About four years ago I tried writing a server in Rust. I had rAthena, Wireshark, and a 2015 client with packet encryption disabled. I could click something in the game and see which bytes went over the wire. Then I’d go back to rAthena and try to figure out what those bytes meant. Sometimes the client would get as far as the next screen. Sometimes that screen was all I had to go on.

I’m 27 now and I’ve picked [Rust Athena](https://github.com/hanar3/rust-athena) back up with a 2026 client. This time I can look at the client through [Rodecomp](https://github.com/rodecomp/rodecomp)(A decompilation of the original client), compare it with what rAthena sends, and try my own version in-game. I wanted to understand something I’d done thousands of times without thinking about it. What am I actually asking the server to do when I click the ground?

## The client changes servers before you can walk

From the player’s side, getting into the game is one sequence. Type your password, pick your character, wait for the town to load. On the wire it takes three TCP connections.

The login server checks the credentials and gives the client the address of the character server. The character server loads the roster and, after you pick someone, gives the client the address of the map server. The client opens a new connection at each handoff. Once the map finishes loading, the client tells the map server it’s ready.

That means the map server has to answer a question on a brand-new socket. How does it know the character server actually sent you? Rust Athena’s character server writes a short-lived transfer record to the database when it sends the client to a map. The map server checks the new connection’s details against that record and consumes it. A second connection can’t reuse the same transfer. [How the Rust server handles admission](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/docs/architecture.md)

## A walk request is five bytes

Say I’m standing at `(156, 191)` in Prontera and click the tile one step to the right, at `(157, 191)`. This is what a request for that tile looks like in our protocol test for the 2026 client.

```text
5f 03 | 27 4b f0
opcode  destination
```

The first two bytes identify the message. That identifier is the opcode. The client sends the low byte first, so `5f 03` reads as `0x035f`, the opcode for a walk request in this client revision.

The next three bytes are the interesting part. Write `27 4b f0` in binary and you get `00100111 01001011 11110000`. Now split those same 24 bits where the fields actually end.

| Bits | Field | Value |
| --- | --- | --- |
| `0010011101` | X, 10 bits | 157 |
| `0010111111` | Y, 10 bits | 191 |
| `0000` | Remaining four bits | 0 |

Notice what happens to the middle byte, `4b`. Its first two bits finish X and its last six bits start Y. That’s why we read across byte boundaries. The server already knows where my character is. All I’ve sent is where I’d like to go.

Here’s the branch that reads them.

```rust
0x035f => {
    let position: MapPosition = decode_body::<_, 3>(reader)?;
    Ok(MapRequest::Move(position.x, position.y))
}
```

Here’s how that split looks in Rust. The same layout carries facing direction in some server replies. For an incoming walk, we read those last four bits and leave them out of `MapRequest::Move`.

```rust
#[derive(DekuRead, DekuWrite)]
#[deku(endian = "big", bit_order = "msb")]
struct MapPosition {
    #[deku(bits = "10")]
    x: u16,
    #[deku(bits = "10")]
    y: u16,
    /// Facing direction in server replies. Unused by the walk request handler.
    #[deku(bits = "4")]
    direction: u8,
}
```

One thing I wanted to keep clear in the Rust code was where a packet ends. TCP gives us a stream. The client can send five bytes for a walk and follow them immediately with another request. A read can return part of the walk or bytes from both requests. Our decoder reads the opcode, then uses `read_exact` to take just the three bytes that belong to this body. Deku, the library that turns the packed bytes into a struct, reads from that little buffer. For example, one test feeds the reader `c0 01 | c9 08 | 5f 03 27 4b f0` as one stream. The first two packets ask about playtime and the cash-shop catalog. Each consumes just its two opcode bytes, so the next read still starts at `5f 03` and produces `Move(157, 191)`. [Packet framing and map request decoder](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/protocol/v20260219.rs)

## …and the server reply is only 12 bytes

We’ve read `5f 03 27 4b f0` and got a `Move(157, 191)`. The connection handler hands those coordinates to the map loop. I’m still at `(156, 191)` as far as the server is concerned. Before it can tell my client to start walking, it has to check whether I can get to that next tile.

```rust
let player = self.players.get_mut(&account)?;
if !player.is_loaded() || !player.steps.is_empty() {
    return None;
}
let source = player.tile;
let route = terrain.route(source, target)?;
```

The search starts with my current tile in a queue. It takes from the front and adds newly reached tiles to the back. That’s breadth-first search. It checks tiles one step away before it checks tiles two steps away.

```rust
let mut visited = HashMap::from([(from, from)]);
let mut pending = VecDeque::from([(from, 0)]);
while let Some(((x, y), steps)) = pending.pop_front() {
    if steps == MAX_STEPS {
        continue;
    }
    // Check neighbors and record how we reached each one.
}
```

When it reaches an open neighbor for the first time, it records the tile it came from. Here’s the part that turns those records back into a route.

```rust
visited.insert(next, (x, y));
if next == to {
    let mut path = vec![to];
    let mut previous = (x, y);
    while previous != from {
        path.push(previous);
        previous = visited[&previous];
    }
    path.reverse();
    return Some(path);
}
pending.push_back((next, steps + 1));
```

For example, if the tile right next to me is open, its parent is my starting tile and there’s nothing else to backtrack through. For a longer walk, the parents give us the route from the destination back to the start, so we reverse it before handing it back. The search stops at 14 steps and checks both adjacent tiles before allowing a diagonal, so I can walk around a corner but can’t cut through it. [Full terrain search](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/terrain.rs#L76-L128)

For our open tile, the route is just `[(157, 191)]`. The map loop adds it to my player’s queue with an arrival time 150 milliseconds from now. It can tell my client to draw the walk right away and update the server-side tile when the step is due.

Now imagine the tile contains a wall. We could send the exact same five bytes and the decoder would still get `(157, 191)`. This time `terrain.route` returns `None` and the `?` exits before we schedule a step or send the walk confirmation. There’s also an early return if I’ve already got steps in my queue. Clicking twice while a walk is in progress won’t replace it in this version. [Route checks and walk scheduling](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/map_sessions.rs#L379-L410)

![Ragnarok Online character standing on a cobblestone street in Prontera, with the cursor over a green tile marker just below the character.](/images/prontera-walk-target.png)

*That green outline under the cursor is the tile I’m about to click.*

When the server accepts the walk, `player_move` builds the reply from the start tick and the two tiles. This is where Deku does the opposite of what it did for the request. It writes the opcode and tick little-endian, then packs the route fields in the order they’re declared, most significant bit first.

```rust
pub fn player_move(tick: u32, source: (u16, u16), destination: (u16, u16)) -> [u8; 12] {
    let packet = NotifyPlayerMove {
        opcode: NotifyPlayerMove::OPCODE,
        walk_start_tick: tick,
        route: WalkRoute::new(source, destination),
    };
    encode_fixed(&packet)
}

#[derive(DekuWrite)]
struct NotifyPlayerMove {
    #[deku(endian = "little")]
    opcode: u16,
    #[deku(endian = "little")]
    walk_start_tick: u32,
    route: WalkRoute,
}

impl NotifyPlayerMove {
    const OPCODE: u16 = 0x0087;
}

#[derive(DekuWrite)]
#[deku(endian = "big", bit_order = "msb")]
struct WalkRoute {
    #[deku(bits = "10")]
    source_x: u16,
    #[deku(bits = "10")]
    source_y: u16,
    #[deku(bits = "10")]
    destination_x: u16,
    #[deku(bits = "10")]
    destination_y: u16,
    #[deku(bits = "4")]
    sub_tile_x: u8,
    #[deku(bits = "4")]
    sub_tile_y: u8,
}
```

The opcode takes two bytes and the tick takes four. The four coordinates and two sub-tile offsets add up to another 48 bits, or six bytes. Here’s the complete reply from the same protocol test as the five-byte request.

```text
87 00 | 78 56 34 12 | 27 0b f2 74 bf 88
opcode  start tick    packed route
```

`87 00` is the little-endian opcode `0x0087`. The next four bytes give the server’s starting tick, `0x12345678` in this test. The last six pack four 10-bit coordinates and two 4-bit sub-tile offsets. They tell the client to draw a walk from `(156, 191)` to `(157, 191)`, with the offsets both set to 8, the center of a tile. The request only needed the destination. The reply gives my client both ends and a time to start. [Walk reply encoder and protocol test](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/protocol/v20260219.rs#L1095-L1105)

If someone’s standing nearby, the same walk also produces a separate update for their client. They get the moving character’s appearance and route so they can draw me walking, even if I just came into view. [Observer update](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/map_sessions.rs#L406-L409)

## What made this more fun the second time

Rodecomp made it much easier to see what the client sends and what it does with the reply. I spent time getting it to build on my Mac. I enjoyed that, too. I came back to understand a game I loved, and getting the client to build was part of it for me.

The tedious bit was going back and forth between Wireshark and rAthena to work out every field. With Codex I could hand it one packet to research, have it implement what it found in a PR, and review the evidence and the code one step at a time. I still got to make sense of why the client behaved the way it did. That was the part I wanted more of.

At 14, I was happy I’d got a Ragnarok server running on Windows. At 27, I’m happy I can follow one click from the bytes my client sends to the character walking across Prontera.
