export type PageHeadingItem = {
  id: string;
  blockId: string;
  /** Index among rendered h1-h3 elements inside the block, or -1 for block-level title */
  headingIndexInBlock: number;
  level: 1 | 2 | 3;
  depth: 0 | 1 | 2;
  text: string;
};
