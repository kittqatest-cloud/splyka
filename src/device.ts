/** What the gallery of a phone offers. Without the general word for pictures an iPhone gives its photos as JPEG, not HEIC; with sounds it would not show the gallery first. */
export const GALLERY = 'video/*,image/jpeg,image/png,image/webp'
/** The editor is open on a phone that works with a computer through the home network. */
export const onPhone = !['localhost', '127.0.0.1'].includes(location.hostname)
