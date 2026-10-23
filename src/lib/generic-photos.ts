export type GenericPhoto = {
  id: string;
  name: string;
  image: string;
};

export const GENERIC_PHOTOS: readonly GenericPhoto[] = [
  {
    id: "generic:electric-guitar",
    name: "Electric guitar",
    image: "/generics/electric-guitar.jpg",
  },
  {
    id: "generic:output-jack",
    name: "Output jack",
    image: "/generics/output-jack.jpg",
  },
];
