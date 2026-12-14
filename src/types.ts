export interface Notebook {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  page_count: number;
}

export interface Page {
  id: string;
  notebook_id: string;
  title: string;
  position: number;
  elements: string;
  created_at: string;
  updated_at: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface BoardElement {
  id: string;
  type: 'stroke' | 'text' | 'graph';
  x: number;
  y: number;
  color?: string;
  width?: number;
  points?: Point[];
  text?: string;
  boxW?: number;
  boxH?: number;
  mode?: 'latex' | 'text';
  fontSize?: number;
  fontFamily?: string;
  textColor?: string;
  /** Graph elements: the equation typed in the graph bar. */
  expression?: string;
  visible?: boolean;
  /** Zoom (px per unit) at which a stroke was drawn, so it scales with the graph. */
  zoom?: number;
  /** Elements sharing a group id move and are selected together. */
  groupId?: string;
}
