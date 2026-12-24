# Partitions

[简体中文](zh-CN/partitions.md)

Not in the released app (0.4.1).

For people who know which partition they want to change. Linux and macOS.

## Open the page

1. In Advanced mode choose the board. Under **Rockchip tools** choose
   **Partitions**.
2. Put the board in [MaskROM mode](use.md#maskrom-mode).
3. Click **Connect and read**. You see each partition, its size and what it
   holds. Nothing is written yet.

## Back up, write or erase

1. Choose a partition, or **A range of sectors**.
2. Choose what to do:
   - **Back up:** saves it to a file, with a checksum file beside it.
   - **Write a file:** takes an unpacked image, such as `boot.img`.
   - **Erase:** fills it with zeros.
3. Click the button and read the question. Leave **Save what is there now to a
   file first** ticked where it is offered.
4. If the page names areas the board needs to start, tick them only when you are
   sure.
5. When you are done, click **Restart the board**.

Most boards can be read only up to 32 MiB from the start. What lies behind that
can be written, but not backed up or checked.

## Save or replace the partition table

- **Save as GPT** or **Save as parameter.txt** keeps the table.
- **Import a table** replaces it. Your data does not move with it. The
  `parameter.txt` needs the line `TYPE: GPT`. Not on the ROCK 4D.

To write a whole `update.img`, see [factory system](factory.md).
