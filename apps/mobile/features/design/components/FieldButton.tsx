import { Button, type ButtonProps } from "./Button";
import { INPUT_HEIGHT, useFieldSize, type InputSize } from "./Input";

/**
 * The button beside a text field: the size and the height the field is drawn
 * at, a phone's 48 included, so the two always line up. `size` is the
 * field's own. It sits at the top of the row, so a field that says what is
 * wrong under itself does not move it.
 */
export function FieldButton({ size, style, ...button }: Omit<ButtonProps, "size" | "variant"> & { size: InputSize }) {
  const drawn = useFieldSize(size);
  return <Button {...button} size={drawn} style={{ alignSelf: "flex-start", flexShrink: 0, height: INPUT_HEIGHT[drawn], ...style }} />;
}
