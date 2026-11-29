#include <libheif/heif.h>
#include <libheif/heif_items.h>
#include <libheif/heif_properties.h>
#include <libheif/heif_sequences.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

/* This single-use module is destroyed by its browser Worker after every file. */
enum { invalid = 1, unsupported = 2, too_large = 3 };
enum { max_edge = 8192, max_pixels = 24000000, max_items = 256 };
struct output {
  uint32_t width, height, original_width, original_height, color_space;
  const uint8_t* pixels;
  uint8_t* exif;
  uint32_t exif_length;
};
static struct output out;

static int dimensions(int w, int h) {
  return w > 0 && h > 0 && w <= max_edge && h <= max_edge && (int64_t)w * h <= max_pixels;
}

static int heif_status(heif_error error) {
  if (error.subcode == heif_suberror_Security_limit_exceeded) return too_large;
  if (error.code == heif_error_Unsupported_feature) return unsupported;
  return invalid;
}

static int supported_items(heif_context* ctx, heif_item_id primary) {
  heif_item_id ids[max_items];
  int count = heif_context_get_number_of_items(ctx);
  if (count < 1 || count > max_items || heif_context_get_list_of_item_IDs(ctx, ids, count) != count) return 0;
  const uint32_t primary_type = heif_item_get_item_type(ctx, primary);
  if (primary_type != heif_item_type_hvc1 && primary_type != heif_item_type_grid) return 0;
  for (int i = 0; i < count; i++) {
    const uint32_t type = heif_item_get_item_type(ctx, ids[i]);
    if (type != heif_item_type_hvc1 && type != heif_item_type_grid &&
        type != heif_item_type_exif && type != heif_item_type_mime) return 0;
  }
  return 1;
}

static uint32_t be32(const uint8_t* p) {
  return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
}

static int color_space(const heif_image_handle* handle) {
  heif_color_profile_nclx* profile = NULL;
  int space = 0;
  if (heif_image_handle_get_nclx_color_profile(handle, &profile).code == heif_error_Ok && profile) {
    // SDR sRGB/BT.709 and Display P3. Explicitly reject HDR or unhandled gamuts.
    if (profile->transfer_characteristics == 16 || profile->transfer_characteristics == 18) space = -1;
    else if (profile->color_primaries == heif_color_primaries_SMPTE_EG_432_1) space = 1;
    else if (profile->color_primaries != 1 && profile->color_primaries != 2) space = -1;
    heif_nclx_color_profile_free(profile);
  }
  if (space < 0) return space;
  const size_t n = heif_image_handle_get_raw_color_profile_size(handle);
  if (!n) return space;
  if (n < 132 || n > 256*1024) return -1;
  uint8_t* icc = (uint8_t*)malloc(n);
  if (!icc) return -1;
  space = -1;
  // Identify the color space from the red primary, without exposing an untrusted
  // ICC profile to the browser or treating a profile's editable name as proof.
  const heif_error error = heif_image_handle_get_raw_color_profile(handle, icc);
  if (!error.code && be32(icc) <= n && !memcmp(icc + 36, "acsp", 4) && !memcmp(icc + 16, "RGB ", 4)) {
    uint32_t count = be32(icc + 128);
    if (count <= 64 && 132 + 12*count <= n) {
      for (uint32_t i = 0; i < count; i++) {
        const uint8_t* tag = icc + 132 + 12*i;
        if (memcmp(tag, "rXYZ", 4)) continue;
        uint32_t start = be32(tag+4), size = be32(tag+8);
        if (start > n-20 || size < 20 || size > n-start || memcmp(icc+start,"XYZ ",4)) break;
        // D50-adapted red X for Display P3 (~0.515) and standard sRGB (~0.436).
        const uint32_t x = be32(icc+start+8);
        if (x >= 33000 && x <= 34600) space = 1;
        if (x >= 27700 && x <= 29500) space = 0;
        break;
      }
    }
  }
  free(icc);
  return space;
}

static void read_exif(heif_context* ctx, const heif_image_handle* handle, heif_item_id primary) {
  // HEIF-native transforms are authoritative. An EXIF tag is only a fallback.
  heif_property_id property;
  if (heif_item_get_properties_of_type(ctx,primary,heif_item_property_type_transform_rotation,&property,1) ||
      heif_item_get_properties_of_type(ctx,primary,heif_item_property_type_transform_mirror,&property,1)) return;
  heif_item_id id;
  if (heif_image_handle_get_list_of_metadata_block_IDs(handle,"Exif",&id,1) != 1) return;
  const size_t length = heif_image_handle_get_metadata_size(handle,id);
  if (length < 12 || length > 65536) return;
  uint8_t* exif = (uint8_t*)malloc(length);
  if (!exif) return;
  if (heif_image_handle_get_metadata(handle,id,exif).code) {
    free(exif);
    return;
  }
  out.exif = exif;
  out.exif_length = length;
}

int ecv_heif_decode(const uint8_t* input, uint32_t length, uint32_t edge) {
  if (!input || length < 24 || length > 10*1024*1024 || !edge || edge > 3072) return invalid;
  int status = invalid;
  heif_context* ctx = heif_context_alloc();
  heif_image_handle* handle = NULL;
  heif_decoding_options* options = NULL;
  heif_image *decoded = NULL, *scaled = NULL;
  if (!ctx) return too_large;
  heif_security_limits limits = *heif_get_global_security_limits();
  limits.max_image_size_pixels = max_pixels;
  limits.max_number_of_tiles = 128;
  limits.max_items = max_items;
  limits.max_color_profile_size = 256*1024;
  limits.max_memory_block_size = 104*1024*1024;
  limits.max_total_memory = 224*1024*1024;
  limits.max_children_per_box = 512;
  limits.max_iloc_extents_per_item = 64;
  limits.max_sequence_frames = 1;
  limits.max_number_of_file_brands = 32;
  if (heif_context_set_security_limits(ctx,&limits).code) goto cleanup;
  heif_context_set_max_decoding_threads(ctx,0);
  heif_error error = heif_context_read_from_memory_without_copy(ctx,input,length,NULL);
  if (error.code) { status = heif_status(error); goto cleanup; }
  if (heif_context_number_of_sequence_tracks(ctx) || heif_context_get_number_of_top_level_images(ctx) != 1) {
    status = unsupported;
    goto cleanup;
  }
  error = heif_context_get_primary_image_handle(ctx,&handle);
  if (error.code) { status = heif_status(error); goto cleanup; }
  const heif_item_id primary = heif_image_handle_get_item_id(handle);
  if (!supported_items(ctx,primary)) { status = unsupported; goto cleanup; }
  const int declared_w = heif_image_handle_get_width(handle), declared_h = heif_image_handle_get_height(handle);
  if (!dimensions(declared_w,declared_h) ||
      !dimensions(heif_image_handle_get_ispe_width(handle),heif_image_handle_get_ispe_height(handle))) {
    status = too_large;
    goto cleanup;
  }
  const int gamut = color_space(handle);
  if (gamut < 0) { status = unsupported; goto cleanup; }
  options = heif_decoding_options_alloc();
  if (!options) { status = too_large; goto cleanup; }
  options->strict_decoding = 1;
  // libheif checks codec-picture sizes before asking libde265 to allocate.
  error = heif_decode_image(handle,&decoded,heif_colorspace_RGB,heif_chroma_interleaved_RGBA,options);
  if (error.code) { status = heif_status(error); goto cleanup; }
  const int w = heif_image_get_width(decoded,heif_channel_interleaved);
  const int h = heif_image_get_height(decoded,heif_channel_interleaved);
  if (!dimensions(w,h) || w != declared_w || h != declared_h) goto cleanup;
  int dw=w, dh=h;
  if (w > (int)edge || h > (int)edge) {
    const int long_edge = w > h ? w : h;
    dw = (int)((int64_t)w*edge/long_edge);
    dh = (int)((int64_t)h*edge/long_edge);
    if (!dw) dw=1;
    if (!dh) dh=1;
    error=heif_image_scale_image(decoded,&scaled,dw,dh,NULL);
    if (error.code) { status=heif_status(error); goto cleanup; }
  }
  size_t stride=0;
  const heif_image* image=scaled?scaled:decoded;
  if (heif_image_get_width(image,heif_channel_interleaved)!=dw ||
      heif_image_get_height(image,heif_channel_interleaved)!=dh) goto cleanup;
  const uint8_t* src=heif_image_get_plane_readonly2(image,heif_channel_interleaved,&stride);
  const size_t row=(size_t)dw*4;
  if (!src || stride<row || stride>max_edge*8) goto cleanup;
  uint8_t* pixels=(uint8_t*)malloc(row*dh);
  if (!pixels) { status=too_large; goto cleanup; }
  for (int y=0; y<dh; y++) memcpy(pixels+row*y,src+stride*y,row);
  out=(struct output){dw,dh,w,h,gamut,pixels,NULL,0};
  read_exif(ctx,handle,primary);
  status=0;
cleanup:
  if (scaled) heif_image_release(scaled);
  if (decoded) heif_image_release(decoded);
  if (options) heif_decoding_options_free(options);
  if (handle) heif_image_handle_release(handle);
  heif_context_free(ctx);
  return status;
}

const struct output* ecv_heif_output(void) { return &out; }
uint32_t ecv_heif_version(void) { return heif_get_version_number(); }
