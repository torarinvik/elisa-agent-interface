# The records between the interface and an agent

The interface and the agent exchange binary WebSocket messages. A message is
one or more records, end to end. Every integer has its low byte first.

## A record

| Bytes | Field | Meaning |
| --- | --- | --- |
| 1 | kind | 1 hello, 2 data, 3 step end |
| 1 | channel | which channel a data record belongs to; 0 otherwise |
| 2 | | zero |
| 4 | step | the step the record belongs to |
| 4 | payload bytes | how many bytes follow this header |
| … | payload | |

## Channels

| Number | Channel | Sent by | A data record's payload |
| --- | --- | --- | --- |
| 1 | video | interface | one frame: rows from the top, four bytes a pixel in the order red, green, blue, alpha |
| 2 | audio | interface | one block of sound: signed 16-bit samples, one channel |
| 3 | characters | interface | the UTF-8 bytes typed since the step before; a line ends with a line feed |
| 4 | text | agent | UTF-8 bytes of what the agent writes; a character may be split between two records |
| 5 | keyboard | agent | key events of 4 bytes each |
| 6 | pointer | agent | pointer events of 8 bytes each |

A key event:

| Bytes | Field | Meaning |
| --- | --- | --- |
| 2 | usage | the key's usage number on the USB HID keyboard page (0x04 is A, 0x28 is Enter, 0xE1 is left shift) |
| 1 | pressed | 1 when the key goes down, 0 when it comes up |
| 1 | | zero |

A pointer event:

| Bytes | Field | Meaning |
| --- | --- | --- |
| 2 | column | where the pointer is in the frame, in pixels from its left edge |
| 2 | row | in pixels from its top edge |
| 1 | buttons | bit 0 left, bit 1 right, bit 2 middle; a set bit is a held button |
| 1 | | zero |
| 2 | wheel | signed wheel steps since the event before; positive scrolls down |

## The conversation

1. The interface sends a **hello** as its first message. Its payload is 16 bytes:

   | Bytes | Field | Value today |
   | --- | --- | --- |
   | 2 | protocol version | 1 |
   | 2 | steps a second | 20 |
   | 2 | frame width in pixels | 320 |
   | 2 | frame height in pixels | 240 |
   | 4 | sound samples a second | 16000 |
   | 2 | sound samples a step | 800 |
   | 1 | bytes a pixel | 4 |
   | 1 | bytes a sample | 2 |

   An agent should read the sizes from the hello and not assume them.

2. The agent answers with a **hello** whose payload is its name in UTF-8.
   The page shows the name.

3. For every step the interface sends one message: a video record, an audio
   record, a characters record if anything was typed, and a **step end**. All
   four carry the step's number. Steps are numbered from when the page opened,
   so the first step an agent sees need not be step 0.

4. The agent may send text, keyboard and pointer records at any time, in
   messages of at most 65536 bytes. The interface does not wait for an answer
   to a step. The step field of what the agent sends is not read.

The interface stops making steps while more than about four megabytes wait to
be sent, and goes on when the agent has caught up. What was typed meanwhile is
sent with the next step.

## What the interface refuses

A message it cannot read is dropped from the first record at fault; records
before that one are shown. The page says which fault it was:

| Number | Fault |
| --- | --- |
| 1 | the message is larger than 65536 bytes |
| 2 | a header or a payload is cut short |
| 3 | the kind is not 1, 2 or 3 |
| 4 | the channel is unknown, or one an interface does not receive |
| 5 | a keyboard or pointer payload is not a whole number of events |
