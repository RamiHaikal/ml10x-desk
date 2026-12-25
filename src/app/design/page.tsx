import { notFound } from "next/navigation";
import { DesignGallery } from "@/components/design-gallery";

/** Every shared component in the current skin. Only `npm run dev` serves it. */
export default function DesignPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DesignGallery />;
}
