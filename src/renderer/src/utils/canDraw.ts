/** Whether the window can show this picture. Damaged data would leave a hole. */
export function canDraw(dataUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(true)
    image.onerror = () => resolve(false)
    image.src = dataUrl
  })
}
