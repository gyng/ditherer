import { use, useContext } from "react";
import {
  CalmFilterContext,
  FilterContext,
  type CalmFilterValue,
  type FilterContextValue,
} from "./filterContextValue";

export const useFilter = (): FilterContextValue => {
  const ctx = useContext(FilterContext);
  if (!ctx) throw new Error("useFilter must be used within FilterProvider");
  return ctx;
};

/** Like `useFilter`, but a new frame of a video does not draw the caller again. */
export const useCalmFilter = (): CalmFilterValue => {
  const ctx = useContext(CalmFilterContext) ?? use(FilterContext);
  if (!ctx) throw new Error("useCalmFilter must be used within FilterProvider");
  return ctx;
};
