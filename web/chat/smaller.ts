import { mostPicture } from '../../protocol/events.ts';

/** Out of a camera a picture is larger than this. Tried with a photographed page: at 1,600 as many words were read as at 2,048, for half the bytes. */
const camera = 3000;
const photo = 1600;
/** On a phone's line that is half a minute. */
const heavy = 1_500_000;

async function drawn(picture: HTMLImageElement, by: number, type: string, quality: number): Promise<Blob | null> {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.naturalWidth * by), height: Math.round(picture.naturalHeight * by) });
  const sheet = canvas.getContext('2d')!;
  if (type === 'image/jpeg') {
    sheet.fillStyle = 'white';
    sheet.fillRect(0, 0, canvas.width, canvas.height);
  }
  sheet.imageSmoothingQuality = 'high';
  sheet.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const packed = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
  // iOS gives the memory of a canvas back late, and soon has none for the next one.
  canvas.width = canvas.height = 0;
  return packed;
}

/** A camera writes into the first bytes how it was held, what it is and where it was. */
const saysMore = async (file: File) => new TextDecoder('latin1').decode(await file.slice(0, 65_536).arrayBuffer()).includes('Exif\0\0');

/**
 * A picture as it goes into a talk: turned as it was held and no larger than a talk may hold. One that is within that stays byte for byte, and so
 * does what this browser cannot open; the agent then gets the file. From a phone it goes lighter, and without where and with what it was taken.
 */
export async function smaller(file: File, isPhone: boolean): Promise<File> {
  if (!/^image\/(jpeg|png|webp|hei[cf])$/.test(file.type)) return file;
  const isSharp = file.type === 'image/png' || file.type === 'image/webp';
  const most = isPhone ? Math.min(heavy, mostPicture.bytes) : mostPicture.bytes;
  const address = URL.createObjectURL(file);
  try {
    // An element and not a bitmap: only this way the browser need not lay 48 million points out in memory.
    const picture = new Image();
    picture.src = address;
    await picture.decode();
    const longest = Math.max(picture.naturalWidth, picture.naturalHeight);
    if (longest <= mostPicture.side && file.size <= most && !/hei[cf]$/.test(file.type) && !(isPhone && (await saysMore(file)))) return file;
    const by = Math.min(1, (isPhone && !isSharp && longest > camera ? photo : mostPicture.side) / longest);
    // A whole page in one picture: so small nobody could read it, and narrow it would be a line. One that is only large is made smaller.
    if (isSharp && by < 1 / 3 && longest > 3 * Math.min(picture.naturalWidth, picture.naturalHeight)) return file;
    let packed = await drawn(picture, by, isSharp ? file.type : 'image/jpeg', isSharp ? 0.92 : 0.85);
    if (isSharp && packed && packed.size > most) packed = await drawn(picture, by, 'image/jpeg', 0.92);
    if (!packed || (by === 1 && isSharp && packed.size >= file.size)) return file;
    const ending = packed.type === 'image/jpeg' ? 'jpg' : packed.type.slice('image/'.length);
    return new File([packed], file.name.replace(/(\.\w+)?$/, `.${ending}`), { type: packed.type });
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(address);
  }
}
