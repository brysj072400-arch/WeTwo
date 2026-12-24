// Keep theme CSS after the regular UI, even when eager imports are hoisted.
import.meta.glob('./*/*.css', { eager:true })
