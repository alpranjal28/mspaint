import { z } from "zod";

export const CreateUserSchema = z.object({
  username: z.string().trim().min(3).max(20),
  email: z.string().email().nonempty(),
  // bcrypt only reads the first 72 bytes: longer would silently be ignored.
  password: z
    .string()
    .min(6, "Password must be at least 6 characters")
    .max(72, "Password must be at most 72 characters"),
});

export const SignInSchema = z.object({
  email: z.string().email().nonempty(),
  password: z.string().nonempty().max(256),
});

export const CreateRoomSchems = z.object({
  name: z.string().nonempty().min(3).max(20),
});
