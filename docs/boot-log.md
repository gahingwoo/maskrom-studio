# Boot log

[简体中文](zh-CN/boot-log.md)

See what the board says while it starts, and how far it gets. The app only
reads. It sends nothing to the board.

## What you need

A USB serial adapter that can do 1500000 baud with 3.3 V signals, wired to the
debug pins of the board:

| Adapter | Board |
|---|---|
| GND | GND |
| RX | TX |

Leave the adapter's 3.3 V or 5 V pin unconnected. The app does not need the
wire from TX of the adapter.

## Read the log

1. Click **Help**, **Boot log**.
2. Choose the port. Keep the speed: 1500000 is right for Rockchip boards.
3. Click **Open**, then switch the board on.

Above the log the app says where the board is, and what to do if it stays
there. **Save** writes the whole log to a file. It is the board's own text:
look through it for names and addresses before you pass it on.

The log goes on during a write and on every other page. If the adapter is
unplugged, the app opens it again when it comes back and marks the gap. It
keeps the newest 50000 lines. Closing the app frees the port.

## When the port does not open

| The app says | Do this |
|---|---|
| ... is using this port | Close the port in that program, then click **Try again**. The app never takes a port away from another program |
| This port seems to be in use (Linux) | Perhaps a program of another user has it. Open it only if you know that nobody uses it |
| ModemManager runs on this computer | Wait half a minute, then try again |
| This user may not open the port (Linux) | Run the command shown there, then sign out and in |

Unreadable text: the speed is wrong. Try 115200. No text with a Raspberry Pi
Debug Probe on Windows: tick **Switch DTR on** before you open the port.

## With an AI assistant

An [assistant](ai-assistant.md) can ask you to open a port. You choose and open
it. Before it reads the log, the app asks you once more, because the text then
goes to the company that provides the assistant. The app takes out passwords,
network names, keys and addresses it recognises, but it cannot know every
secret: do not log in on the board meanwhile. **Stop it** on the page
**Boot log** takes the permission back; it also ends when you open a port anew.

In a terminal, with the command from the page **AI assistant**:

```
maskrom-studio ports
maskrom-studio serial request
maskrom-studio serial read --follow
maskrom-studio serial release
```
