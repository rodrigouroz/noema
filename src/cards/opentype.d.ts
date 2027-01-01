declare module "@shuding/opentype.js" {
  export function parse(data: ArrayBuffer): {
    getAdvanceWidth(text: string, size: number): number;
  };
}
