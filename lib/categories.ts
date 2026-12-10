// Business categories the owner picks from, each with the schema.org type its
// public page declares. A more specific type helps search engines and AI
// assistants understand what the business is.
export const CATEGORIES = [
  { value: "barbershop", label: "Barbershop", schemaType: "HairSalon" },
  { value: "hair-salon", label: "Hair salon", schemaType: "HairSalon" },
  { value: "beauty-salon", label: "Beauty salon", schemaType: "BeautySalon" },
  { value: "nail-salon", label: "Nail salon", schemaType: "NailSalon" },
  { value: "spa", label: "Spa", schemaType: "DaySpa" },
  { value: "massage", label: "Massage", schemaType: "HealthAndBeautyBusiness" },
  { value: "tattoo", label: "Tattoo studio", schemaType: "TattooParlor" },
  { value: "fitness", label: "Personal trainer", schemaType: "ExerciseGym" },
  { value: "physio", label: "Physiotherapist", schemaType: "Physiotherapy" },
  { value: "pet-grooming", label: "Pet groomer", schemaType: "LocalBusiness" },
  { value: "tutoring", label: "Tutor", schemaType: "LocalBusiness" },
  { value: "photography", label: "Photographer", schemaType: "LocalBusiness" },
  { value: "other", label: "Other", schemaType: "LocalBusiness" },
] as const;

/**
 * The label for a category value. Owners pick from CATEGORIES, but the Data
 * API would let one write any text, line breaks included; that text reaches
 * llms.txt and the MCP tools, so anything unknown reads as "Other".
 */
export function categoryLabel(value: string): string {
  return CATEGORIES.find((category) => category.value === value)?.label ?? "Other";
}

export function schemaTypeFor(value: string): string {
  return CATEGORIES.find((category) => category.value === value)?.schemaType ?? "LocalBusiness";
}
