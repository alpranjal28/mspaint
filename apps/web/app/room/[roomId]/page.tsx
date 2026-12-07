import LoadingCanvas from "../../../components/LoadingCanvas";

export default async function RoomPage({
  params,
}: {
  params: Promise<{ roomId: string }>;
}) {
  const { roomId } = await params;
  return <LoadingCanvas roomId={Number(roomId)} />;
}
