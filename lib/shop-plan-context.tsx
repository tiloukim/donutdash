'use client'

import { createContext, useContext } from 'react'

/**
 * What this shop signed up for, so portal pages can hide what doesn't apply.
 *
 *   posEnabled   — dd_shops.pos_enabled: uses the DonutDash register (POS).
 *                  Off = online/delivery shop: no POS Sales, register-only
 *                  menu fields, or register rewards. Toggled at /admin/shops.
 *   surpriseOnly — dd_shops.surprise_only: joined just to sell Surprise Boxes.
 *
 * Defaults to the full portal until the shop loads, so an existing POS shop
 * never flashes a trimmed one.
 */
export interface ShopPlan {
  posEnabled: boolean
  surpriseOnly: boolean
}

export const FULL_PLAN: ShopPlan = { posEnabled: true, surpriseOnly: false }

export const ShopPlanContext = createContext<ShopPlan>(FULL_PLAN)

export function useShopPlan(): ShopPlan {
  return useContext(ShopPlanContext)
}
