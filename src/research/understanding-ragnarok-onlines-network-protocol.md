---
title: "Understanding Ragnarok Online’s network protocol"
description: "I came back to the game that got me into programming and followed one click from the client to my Rust server."
category: Draft
author: Vitor Moreno
---

I was 14 when I compiled rAthena on Windows and logged into a Ragnarok Online server I was running myself. I’d been playing Ragnarok for years. I wanted to run my own server, and that ended up being how I got into programming.

About four years ago I tried writing a server in Rust. I had rAthena, Wireshark, and a 2015 client with packet encryption disabled. I could click something in the game and see which bytes went over the wire. Then I’d go back to rAthena and try to figure out what those bytes meant. Sometimes the client would get as far as the next screen. Sometimes that screen was all I had to go on.

I’m 27 now and I’ve picked [Rust Athena](https://github.com/hanar3/rust-athena) back up with a 2026 client. This time I can look at the client through [Rodecomp](https://github.com/rodecomp/rodecomp), compare it with what rAthena sends, and try my own version in-game. I wanted to understand something I’d done thousands of times without thinking about it. What am I actually asking the server to do when I click the ground?

## The client changes servers before you can walk

From the player’s side, getting into Prontera is one sequence. Type your password, pick your character, wait for the town to load. On the wire it takes three TCP connections.

The login server checks the credentials and gives the client the address of the character server. The character server loads the roster and, after you pick someone, gives the client the address of the map server. The client opens a new connection at each handoff. Once the map finishes loading, the client tells the map server it’s ready.

That means the map server has to answer a question on a brand-new socket. How does it know the character server actually sent you? Rust Athena’s character server writes a short-lived transfer record to the database when it sends the client to a map. The map server checks the new connection’s details against that record and consumes it. A second connection can’t reuse the same transfer. [How the Rust server handles admission](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/docs/architecture.md)

## A walk request is five bytes

On the map connection, the first two bytes of a walk request identify the message. That identifier is the opcode. For the client revision I’m using, it’s `0x035f`. The next three bytes hold the destination. Here’s the branch that reads them.

```rust
0x035f => {
    let position: MapPosition = decode_body::<_, 3>(reader)?;
    Ok(MapRequest::Move(position.x, position.y))
}
```

The coordinates are 10 bits each. That leaves four bits in the third byte. The same layout can carry facing direction in server replies, so the decoder reads that field too. The walk handler only needs the coordinates.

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

One thing I wanted to keep clear in the Rust code was where a packet ends. TCP gives us a stream. The client can send five bytes for a walk and follow them immediately with another request. A read can return part of the walk or bytes from both requests. Our decoder reads the opcode, then uses `read_exact` to take just the three bytes that belong to this body. Deku, the library that turns the packed bytes into a struct, reads from that little buffer. The next request stays available for the next read. [Packet framing and map request decoder](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/protocol/v20260219.rs)

## A destination is only a request

Say I click a tile on the other side of a wall. The packet still contains a perfectly valid pair of coordinates. Whether I can walk there depends on where I am and what’s on the map. Rust Athena can load Prontera’s walkability data from a local rAthena map cache. The map loop uses that data to look for a route and schedules when my character will reach each tile.

Here’s the part I like. By the time the map loop gets a `Move(x, y)`, it can work entirely in tiles and routes. The packet decoder knows that X takes 10 bits. The terrain code knows whether the tile can be crossed. I can change how the server checks a route without touching how it reads those five bytes.

Once the server accepts the walk, it tells my client where I started, where I’m going, and when the walk started according to the server’s clock. It also tells nearby players that my character is moving. Their clients may have just gained sight of me, so their message carries my appearance as well as the movement. All I did was click, but the server had to decide what each client needed to know. [Map movement and observer updates](https://github.com/hanar3/rust-athena/blob/970d79056fbf27e6d7301008b5f3669af43d9163/core/src/map_sessions.rs#L379-L410)

## What made this more fun the second time

Rodecomp made it much easier to see what the client sends and what it does with the reply. I spent time getting it to build on my Mac. I enjoyed that, too. I came back to understand a game I loved, and getting the client to build was part of it for me.

The tedious bit was going back and forth between Wireshark and rAthena to work out every field. With Codex I could hand it one packet to research, have it implement what it found in a PR, and review the evidence and the code one step at a time. I still got to make sense of why the client behaved the way it did. That was the part I wanted more of.

At 14, I was happy I’d got a Ragnarok server running on Windows. At 27, I’m happy I can follow one click from the bytes my client sends to the character walking across Prontera.
