/** Pure limits shared by archive admission and the actual document adapters. */
export const IMAGE_LIMITS={bytes:20*1024*1024,pixels:16_000_000,dimension:16000,pdfBytes:50*1024*1024} as const;
export const TEXT_LIMITS={bytes:1024*1024,characters:120000,lines:3000,pages:200,pdfBytes:50*1024*1024} as const;
