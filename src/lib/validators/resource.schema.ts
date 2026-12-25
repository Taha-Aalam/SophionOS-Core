import { z } from "zod";

import { RESOURCE_STATUS, RESOURCE_TYPE } from "../utils/constants";

const resourceStatusValues = [
  RESOURCE_STATUS.INBOX,
  RESOURCE_STATUS.TO_REVIEW,
  RESOURCE_STATUS.ACTIVE,
  RESOURCE_STATUS.COMPLETED,
] as const;

const resourceTypeValues = [
  RESOURCE_TYPE.WEBSITE,
  RESOURCE_TYPE.ARTICLE,
  RESOURCE_TYPE.VIDEO,
  RESOURCE_TYPE.DOCUMENT,
  RESOURCE_TYPE.PODCAST,
  RESOURCE_TYPE.SOCIAL_MEDIA,
  RESOURCE_TYPE.TOOL,
] as const;

const nullableUuidSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.string().uuid().nullable().optional(),
);

const urlSchema = z.preprocess(
  (value) => {
    if (value === "" || value === null || value === undefined) return null;
    if (typeof value !== "string") return value;
    if (/^https?:\/\//i.test(value)) return value;
    try {
      new URL(`https://${value}`);
      return `https://${value}`;
    } catch {
      return value;
    }
  },
  z
    .string()
    .url("Must be a valid URL")
    .refine((value) => {
      try {
        return /^https?:$/.test(new URL(value).protocol);
      } catch {
        return false;
      }
    }, "Must be an http(s) URL")
    .nullable()
    .optional(),
);

const resourceBaseSchema = z
  .object({
    area_id: nullableUuidSchema,
    topic_id: nullableUuidSchema,
    name: z.string().min(1, "Name is required").max(255),
    url: urlSchema,
    reason: z.string().max(1000).nullable().optional(),
  })
  .strict();

export const createResourceSchema = resourceBaseSchema.extend({
  type: z.enum(resourceTypeValues).default(RESOURCE_TYPE.WEBSITE),
  status: z.enum(resourceStatusValues).optional(),
  favorite: z.boolean().default(false),
  is_archived: z.boolean().default(false),
  goal_ids: z.array(z.string().uuid()).default([]),
  task_ids: z.array(z.string().uuid()).default([]),
  area_ids: z.array(z.string().uuid()).default([]),
  project_ids: z.array(z.string().uuid()).default([]),
  project_id: z.string().uuid().nullable().optional(),
});

export const updateResourceSchema = resourceBaseSchema
  .extend({
    type: z.enum(resourceTypeValues).optional(),
    status: z.enum(resourceStatusValues).optional(),
    favorite: z.boolean().optional(),
    project_id: z.string().uuid().nullable().optional(),
    is_archived: z.boolean().optional(),
    goal_ids: z.array(z.string().uuid()).optional(),
    task_ids: z.array(z.string().uuid()).optional(),
    area_ids: z.array(z.string().uuid()).optional(),
    project_ids: z.array(z.string().uuid()).optional(),
  })
  .partial()
  .strict();