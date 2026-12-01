import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const research = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/research' }),
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    category: z.string().trim().min(1).default('Engineering notes'),
    author: z.string().trim().min(1).default('Vitor Moreno'),
    date: z.iso.date().optional(),
  }),
});

const projects = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/projects' }),
  schema: z.object({
    title: z.string().trim().min(1),
    category: z.string().trim().min(1),
    url: z.url({ protocol: /^https?$/ }),
    order: z.int().optional(),
  }),
});

export const collections = { research, projects };
