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
  type: 'stroke' | 'text';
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
}
