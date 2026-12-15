export const slot = `extends Node2D

# A canvas item owns a deformed triangle list in skeleton-local coordinates.
var source_vertices := PackedVector2Array()
var blend := "normal"
var _vertices := PackedVector2Array()
var _uv := PackedVector2Array()
var _indices := PackedInt32Array()
var _texture: Texture2D
var _tint := Color.WHITE
var _mode := ""
var _custom: ShaderMaterial

static func prepare(record: Dictionary) -> Dictionary:
    var shape := record.duplicate()
    var coords := PackedVector2Array()
    for i in range(0,record.uv.size(),2):
        coords.append(Vector2(record.uv[i],record.uv[i+1]))
    shape.uv = coords
    shape.triangles = PackedInt32Array(record.triangles)
    shape.bones = PackedInt32Array(record.bones)
    shape.vertices = PackedFloat32Array(record.vertices)
    return shape

func skin_vertices(shape: Dictionary, world: Array[Transform2D], bone: int, deform: Array) -> void:
    var vertices: PackedFloat32Array = shape.vertices
    var bones: PackedInt32Array = shape.bones
    var points := PackedVector2Array()
    if bones.is_empty():
        var m := world[bone]
        for i in range(0,vertices.size(),2):
            var local := Vector2(vertices[i],-vertices[i+1])
            if i+1 < deform.size():
                local += Vector2(deform[i],-deform[i+1])
            points.append(m * local)
    else:
        var vi := 0
        var di := 0
        var bi := 0
        while bi < bones.size():
            var influences := bones[bi]
            bi += 1
            var point := Vector2.ZERO
            for n in influences:
                var local := Vector2(vertices[vi],-vertices[vi+1])
                if di+1 < deform.size():
                    local += Vector2(deform[di],-deform[di+1])
                point += (world[bones[bi]] * local) * vertices[vi+2]
                bi += 1
                vi += 3
                di += 2
            points.append(point)
    source_vertices = points

func _material(pma: bool, dark: Vector3) -> void:
    var custom := pma or dark != Vector3.ZERO
    var tag := str(custom) + blend
    if tag != _mode:
        _mode = tag
        if custom:
            var mode := "blend_mix"
            if blend in ["additive","screen"]: mode = "blend_add"
            if blend == "multiply": mode = "blend_mul"
            var shader := Shader.new()
            shader.code = "shader_type canvas_item; render_mode " + mode + """;
uniform bool pma;
uniform vec3 dark;
varying vec4 tint;
void vertex() { tint = COLOR; }
void fragment() {
    vec4 tex = texture(TEXTURE,UV);
    if (pma) tex.rgb = clamp(tex.rgb / max(tex.a,0.00001),0.0,1.0);
    COLOR = vec4(tex.rgb*tint.rgb + dark*(1.0-tex.a),tex.a*tint.a);
}
"""
            _custom = ShaderMaterial.new()
            _custom.shader = shader
            material = _custom
        elif blend in ["additive","screen","multiply"]:
            var plain := CanvasItemMaterial.new()
            plain.blend_mode = CanvasItemMaterial.BLEND_MODE_MUL if blend == "multiply" else CanvasItemMaterial.BLEND_MODE_ADD
            material = plain
        else:
            material = null
    if custom:
        _custom.set_shader_parameter("pma",pma)
        _custom.set_shader_parameter("dark",dark)

func paint(shape: Dictionary, tex: Texture2D, tint: Array, masks: Array) -> void:
    _texture = tex
    _tint = Color(tint[0],tint[1],tint[2],tint[3])
    _material(shape.pma, Vector3(tint[4],tint[5],tint[6]))
    _vertices = source_vertices
    _indices = shape.triangles
    _uv = shape.uv
    if not masks.is_empty():
        _clip(masks)
    visible = not _indices.is_empty() and _tint.a > 0.0001
    queue_redraw()

func _draw() -> void:
    if _texture and not _indices.is_empty():
        RenderingServer.canvas_item_add_triangle_array(get_canvas_item(),_indices,_vertices,
            PackedColorArray([_tint]),_uv,PackedInt32Array(),PackedFloat32Array(),_texture.get_rid())

# Split both XY and UV at each crossing. Triangulation handles concave masks.
# Complement clipping successively subtracts each triangle from the pieces.
func mask(shape: Dictionary) -> Dictionary:
    var triangles := []
    var ids := Geometry2D.triangulate_polygon(source_vertices)
    for i in range(0,ids.size(),3):
        var a := source_vertices[ids[i]]
        var b := source_vertices[ids[i+1]]
        var c := source_vertices[ids[i+2]]
        triangles.append([a,b,c] if (b-a).cross(c-a)>0 else [a,c,b])
    return {"end_slot":shape.end_slot,"inverse":shape.inverse,"triangles":triangles}

static func _half(poly: Array, a: Vector2, b: Vector2, side: int) -> Array:
    var out := []
    var last: Vector4 = poly.back()
    var d := (b-a).cross(Vector2(last.x,last.y)-a)*side
    for next: Vector4 in poly:
        var next_d := (b-a).cross(Vector2(next.x,next.y)-a)*side
        if (d < 0) != (next_d < 0):
            out.append(last.lerp(next,d/(d-next_d)))
        if next_d >= 0:
            out.append(next)
        last = next
        d = next_d
    return out

static func _apply(polygons: Array, clip: Dictionary) -> Array:
    var result := []
    for tri in clip.triangles:
        var outside := []
        for source in polygons:
            var poly: Array = source
            for j in 3:
                var a: Vector2 = tri[j]
                var b: Vector2 = tri[(j+1)%3]
                if clip.inverse:
                    var piece := _half(poly,a,b,-1)
                    if piece.size() >= 3:
                        outside.append(piece)
                poly = _half(poly,a,b,1)
                if poly.size() < 3:
                    break
            if not clip.inverse and poly.size() >= 3:
                result.append(poly)
        if clip.inverse:
            polygons = outside
    return polygons if clip.inverse else result

func _clip(masks: Array) -> void:
    var points := PackedVector2Array()
    var coords := PackedVector2Array()
    var ids := PackedInt32Array()
    for i in range(0,_indices.size(),3):
        var polygons := [[]]
        for j in 3:
            var k := _indices[i+j]
            var pos := _vertices[k]
            var uv := _uv[k]
            polygons[0].append(Vector4(pos.x,pos.y,uv.x,uv.y))
        for clip in masks:
            polygons = _apply(polygons,clip)
        for poly in polygons:
            var base := points.size()
            for v in poly:
                points.append(Vector2(v.x,v.y))
                coords.append(Vector2(v.z,v.w))
            for j in range(2,poly.size()):
                ids.append(base)
                ids.append(base+j-1)
                ids.append(base+j)
    _vertices = points
    _uv = coords
    _indices = ids
`
