-- AlterTable
ALTER TABLE "RoomParticipant" ADD COLUMN     "deniedAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'approved';
