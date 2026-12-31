ENTRY(_start)

MEMORY {
  /* Catalyst 3750G has 128 MiB RAM; load research ELF at 0x01000000 */
  RAM (rwx) : ORIGIN = 0x01000000, LENGTH = 16M
}

SECTIONS {
  .text : {
    *(.text._start)
    *(.text*)
  } > RAM

  .rodata : {
    *(.rodata*)
  } > RAM

  .data : {
    *(.data*)
  } > RAM

  .bss (NOLOAD) : {
    _bss_start = .;
    *(.bss*)
    *(COMMON)
    _bss_end = .;
  } > RAM
}
