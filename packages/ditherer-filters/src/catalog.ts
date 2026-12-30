export interface FilterCatalogEntry {
  /** Never changes. Save this, not the shown name. */
  id: string;
  displayName: string;
  filterName: string;
  category: string;
  description: string;
}

export { filterCatalog } from "./generated/filter-catalog";
